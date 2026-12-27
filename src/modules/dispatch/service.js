import { afterCommit } from '../../lib/afterCommit.js';
import { conflict, forbidden, notFound } from '../../lib/errors.js';
import { keys } from '../../redis.js';
import { findNear, positionsOf } from '../riders/location.js';
import { noteOffer } from '../riders/offerHint.js';
import { publishOrder } from '../tracking/publisher.js';
import { LAST_ATTEMPT, RETRY_MS } from './queue.js';
import { acceptOffer, closeOffer, findOffer, findWaiting, offerOrder, waitingNear } from './repo.js';
import { BATCH_PICKUP_M, SURGE_BATCH_PICKUP_M } from './scoring.js';
import { isSurging } from './surge.js';

// The wide ring is asked only when the near one has nobody free. The limits are high, because full riders are dropped later, in SQL.
const RINGS = [{ km: 3, limit: 200 }, { km: 8, limit: 1000 }];
const WIDEST_KM = RINGS.at(-1).km;
const MAX_BUSY = 10;

// Several jobs may want the same riders. Each BUSY means others filled them, so look again at who is left.
async function tryRing({ db, config }, orderId, near, options) {
  let result = { outcome: 'FULL' };
  for (let i = 0; i < MAX_BUSY && near.length; i++) {
    result = await offerOrder(db, orderId, near, { ttlSeconds: config.offerTtlSeconds, ...options });
    if (result.outcome !== 'BUSY') break;
  }
  return result;
}

// Safe to run twice, or at the same time as itself: offerOrder checks everything again under the row lock.
export async function dispatchOrder(deps, { orderId, attempt = 0 }) {
  const { db, redis, queue, config } = deps;
  const pickup = await findWaiting(db, orderId);
  if (!pickup) return;
  const surging = config.surge && await isSurging(redis.commands, pickup.restaurant_id);
  const batchPickupM = config.batching ? (surging ? SURGE_BATCH_PICKUP_M : BATCH_PICKUP_M) : 0;
  // In a surge the near riders are mostly full, so the first search is already the wide one.
  for (const { km, limit } of surging ? RINGS.slice(-1) : RINGS) {
    const { outcome, offer } = await tryRing(deps, orderId, await findNear(redis.commands, pickup, km, limit), { batchPickupM, freshOnly: km < WIDEST_KM });
    if (outcome === 'CLOSED') return;
    if (outcome === 'OFFERED') noteOffer(db, offer.rider_id);
    if (outcome === 'OFFERED') return queue.expireLater(offer, config.offerTtlSeconds);
  }
  if (attempt < LAST_ATTEMPT) await queue.dispatch([orderId], { tag: attempt + 1, attempt: attempt + 1, delay: RETRY_MS[attempt] });
}

// Room for `slots` more orders appeared here, so the oldest waiting orders nearby try again now.
export const wakeWaiting = ({ db, queue }, point, slots) => afterCommit(async () =>
  queue.dispatch(await waitingNear(db, point, WIDEST_KM, slots)));

export const wakeNearRider = (deps, riderId, slots) => afterCommit(async () => {
  const [position] = await positionsOf(deps.redis.commands, [riderId]);
  if (position) await wakeWaiting(deps, position, slots);
});

async function passOn(deps, offer, riderId) {
  // The offer id as tag: a plain tag could be ignored, because the job that made this offer may still be finishing.
  await deps.queue.dispatch([offer.order_id], { tag: offer.id });
  await wakeNearRider(deps, riderId, 2); // one slot, but the oldest waiting order may be the one just passed on
}

export async function expireOffer(deps, { orderId, offerId }) {
  const offer = { id: offerId, order_id: orderId };
  const riderId = await closeOffer(deps.db, offer, 'EXPIRED');
  if (riderId) await passOn(deps, offer, riderId);
}

async function ownOffer(db, riderId, id) {
  const offer = await findOffer(db, id);
  if (!offer) throw notFound('OFFER_NOT_FOUND', 'No such offer');
  if (offer.rider_id !== riderId) throw forbidden('This offer belongs to someone else');
  return { ...offer, id };
}

async function refuse(db, id) {
  const { status, late, order_id } = await findOffer(db, id);
  if (status === 'EXPIRED' || (status === 'PENDING' && late)) throw conflict('OFFER_EXPIRED', 'This offer has expired');
  throw conflict('OFFER_NOT_OPEN', `This offer for order ${order_id} is ${status}`);
}

export async function accept(deps, riderId, offerId) {
  const { db, redis } = deps;
  const offer = await ownOffer(db, riderId, offerId);
  const order = await acceptOffer(db, offer);
  if (!order) return refuse(db, offerId);
  await Promise.all([
    afterCommit(() => redis.commands.sadd(keys.riderOrders(riderId), order.id)),
    publishOrder(deps, order),
  ]);
  return { offer_id: offer.id, order_id: offer.order_id, status: 'ACCEPTED' };
}

export async function decline(deps, riderId, offerId) {
  const offer = await ownOffer(deps.db, riderId, offerId);
  if (!await closeOffer(deps.db, offer, 'DECLINED')) await refuse(deps.db, offerId);
  await passOn(deps, offer, riderId);
  return { offer_id: offer.id, order_id: offer.order_id, status: 'DECLINED' };
}
