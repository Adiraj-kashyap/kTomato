import { badRequest, conflict, forbidden, notFound, unauthenticated } from '../../lib/errors.js';
import { afterCommit } from '../../lib/afterCommit.js';
import { keys } from '../../redis.js';
import { wakeNearRider, wakeWaiting } from '../dispatch/service.js';
import { publishOrder } from '../tracking/publisher.js';
import { hashBody } from './body.js';
import { check, isParty, ownerColumn } from './machine.js';
import { priceItems } from './pricing.js';
import { findByKey, findOrder, findOrderContext, freeRiderSlot, insertOrder, listOrders, lockOrder, moveOrder, releaseOffer } from './repo.js';

const NO_ORDER = () => notFound('ORDER_NOT_FOUND', 'No such order');

const REFUSALS = {
  FORBIDDEN: () => forbidden('You may not make this change to this order'),
  PAYMENT_REQUIRED: () => conflict('PAYMENT_REQUIRED', 'The order is not paid yet'),
  NO_RIDER: () => conflict('NO_RIDER', 'No rider has accepted this order yet'),
  ILLEGAL_TRANSITION: (from, to) => conflict('ILLEGAL_TRANSITION', `${from} cannot go to ${to}`),
};

async function followUp(deps, order) {
  const { status, rider_id } = order;
  if (status === 'READY') return deps.queue.dispatch([order.id]);
  // Accept did this already. Again, in case Redis lost its data since then.
  if (status === 'PICKED_UP') return afterCommit(() => deps.redis.commands.sadd(keys.riderOrders(rider_id), order.id));
  if (status !== 'DELIVERED' && status !== 'CANCELLED') return;
  if (rider_id) await afterCommit(() => deps.redis.commands.srem(keys.riderOrders(rider_id), order.id));
  if (status === 'DELIVERED') return wakeNearRider(deps, rider_id, 1);
  // A withdrawn offer freed a rider close to the restaurant. Before READY there was no offer.
  if (order.ready_at) await wakeWaiting(deps, { lat: order.pickup_lat, lng: order.pickup_lng }, 1);
}

// Runs after commit, only for real changes.
export const onStatusChanged = (deps, order) => Promise.all([publishOrder(deps, order), followUp(deps, order)]);

async function buildOrder(db, customerId, body) {
  const itemRefs = body.items.map((item) => item.menu_item_id?.toLowerCase() ?? item.name);
  const context = await findOrderContext(db, { restaurantId: body.restaurant_id, customerId, itemRefs });
  if (!context) throw notFound('RESTAURANT_NOT_FOUND', 'No such restaurant');
  if (!context.customer_id) throw unauthenticated('UNAUTHENTICATED', 'This account no longer exists');
  if (context.lat === null || context.lng === null) throw badRequest('VALIDATION_ERROR', 'This restaurant has no location, so it cannot take orders');
  const { items, total } = priceItems(body.items, context.menu, context.eval_batch !== null);
  const home = context.customer_lat === null || context.customer_lng === null
    ? { lat: context.lat, lng: context.lng }
    : { lat: context.customer_lat, lng: context.customer_lng };
  const drop = body.drop ?? home;
  return {
    customer_id: customerId, restaurant_id: body.restaurant_id, items, total_paise: total, eval_batch: context.eval_batch,
    pickup_lat: context.lat, pickup_lng: context.lng, drop_lat: drop.lat, drop_lng: drop.lng,
  };
}

export async function createOrder({ db }, actor, key, body) {
  const request_hash = hashBody(body);
  const order = { ...await buildOrder(db, actor.id, body), idempotency_key: key, request_hash };
  const created = await insertOrder(db, order, actor.role);
  if (created) return { order: created, replayed: false };
  const existing = await findByKey(db, actor.id, key);
  if (existing.request_hash !== request_hash) throw conflict('IDEMPOTENCY_KEY_REUSED', 'This Idempotency-Key was used with a different body');
  return { order: existing, replayed: true };
}

export async function getOrder({ db }, actor, id) {
  const order = await findOrder(db, id);
  if (!order) throw NO_ORDER();
  if (!isParty(order, actor)) throw forbidden('This order belongs to someone else');
  return order;
}

export const getOwnOrders = ({ db }, actor, limit) => listOrders(db, ownerColumn(actor.role), actor.id, limit);

export async function transition(deps, actor, { id, to, reason }) {
  const { order, changed } = await deps.db.tx(async (client) => {
    const current = await lockOrder(client, id);
    if (!current) throw NO_ORDER();
    const refusal = check(current, to, actor);
    if (refusal) throw REFUSALS[refusal](current.status, to);
    const isRepeat = current.status === to;
    if (!isRepeat) {
      await moveOrder(client, { id, to, actor, reason });
      if (current.status === 'READY' && to === 'CANCELLED') await releaseOffer(client, id);
      if (to === 'DELIVERED') await freeRiderSlot(client, current.rider_id);
    }
    return { order: await findOrder(client, id), changed: !isRepeat };
  });
  if (changed) await onStatusChanged(deps, order);
  return order;
}
