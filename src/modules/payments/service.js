import { AppError, conflict, notFound } from '../../lib/errors.js';
import { hashBody } from '../orders/body.js';
import { findOrder, lockOrder, moveOrder } from '../orders/repo.js';
import { onStatusChanged } from '../orders/service.js';
import { findEventHash, insertEvent, setPaymentStatus } from './repo.js';

const SYSTEM = { role: 'system', id: null };

function outcomeFor(order) {
  if (order.status === 'CANCELLED') return 'REFUND_DUE';
  return order.payment_status === 'PAID' ? 'ALREADY_PAID' : 'APPLIED';
}

async function applyPayment(client, order, outcome, autoAccept) {
  if (outcome === 'ALREADY_PAID') return null;
  await setPaymentStatus(client, order.id, outcome === 'REFUND_DUE' ? 'REFUND_DUE' : 'PAID');
  if (outcome === 'REFUND_DUE' || !autoAccept) return null;
  await moveOrder(client, { id: order.id, to: 'ACCEPTED', actor: SYSTEM });
  return findOrder(client, order.id);
}

// The event must already have a valid signature.
export async function receiveEvent(deps, event) {
  const { db, config } = deps;
  if (event.type !== 'payment.succeeded') return { duplicate: false };
  const { order_id, amount } = event.data;
  const body_hash = hashBody(event);
  const { duplicate, accepted } = await db.tx(async (client) => {
    const order = await lockOrder(client, order_id);
    if (!order) throw notFound('ORDER_NOT_FOUND', 'No such order');
    const outcome = outcomeFor(order);
    // The total stands in for the amount: any other amount is refused below, and never stored.
    if (!await insertEvent(client, { id: event.id, order_id, body_hash, amount_paise: order.total_paise, outcome })) {
      if (await findEventHash(client, event.id) !== body_hash) throw conflict('EVENT_ID_REUSED', 'This event id was used with a different body');
      return { duplicate: true };
    }
    // Throwing undoes the insert, so a corrected event may still arrive with the same id.
    if (Math.round(amount * 100) !== order.total_paise) throw new AppError(422, 'AMOUNT_MISMATCH', 'The amount is not the order total');
    return { duplicate: false, accepted: await applyPayment(client, order, outcome, config.autoAcceptOnPayment) };
  });
  if (accepted) await onStatusChanged(deps, accepted);
  return { duplicate };
}
