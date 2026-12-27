const plural = (n) => `${n} ${n === 1 ? 'minute' : 'minutes'}`;

// Each gets the row of the order and the minutes past the limit of its rule in delay.js.
const EXPLAIN = {
  CANCELLED: () => 'The order was cancelled.',
  PAYMENT_PENDING: () => 'We have not received the payment yet, so the kitchen has not started.',
  KITCHEN_SLOW: (order, late) => `The kitchen ${order.ready_at ? 'took' : 'is taking'} ${plural(late)} longer than planned.`,
  NO_RIDER_AVAILABLE: () => 'No rider has been free nearby so far, and we keep looking.',
  RIDERS_NOT_RESPONDING: (order) => (order.rider_id
    ? 'Finding a rider took longer than usual.'
    : 'The riders we asked did not take the order, so we are asking others.'),
  RIDER_SILENT: () => 'We have had no new position from the rider for over a minute, so the arrival time is less certain.',
  RIDER_LATE_TO_PICKUP: () => 'The rider is taking longer than usual to reach the restaurant.',
  LONG_TRIP: (order, late) => `This is ${plural(late)} later than our first estimate.`,
  ON_TIME: () => 'We know of no delay.',
};
export const explainDelay = (order, reason, lateMinutes) => EXPLAIN[reason](order, lateMinutes);

const STATUS = {
  PLACED: ({ payment_status }) => (payment_status === 'PENDING'
    ? 'Your order is placed and waits for the payment.'
    : 'Your order is placed and paid. The restaurant has not accepted it yet.'),
  ACCEPTED: () => 'The restaurant has accepted your order and is preparing it.',
  READY: ({ has_rider }) => (has_rider
    ? 'Your order is ready, and a rider is assigned to collect it from the restaurant.'
    : 'Your order is ready at the restaurant, and we are looking for a rider.'),
  PICKED_UP: () => 'The rider has picked up your order and is on the way.',
  DELIVERED: (_, at) => `Your order was delivered at ${at}.`,
  CANCELLED: ({ payment_status }, at) => `Your order was cancelled at ${at}.${payment_status === 'REFUND_DUE' ? ' Your payment is due to be refunded.' : ''}`,
};

// facts: what the tools return, by tool name. Always works, so the customer gets an answer without the model.
export function describe(facts) {
  const order = facts.get_order;
  const { eta_minutes: eta } = facts.get_delivery_eta;
  const { reason, explanation } = facts.get_delay_reason;
  const since = facts.get_order_timeline.findLast(({ event }) => event === order.status)?.at;
  const parts = [STATUS[order.status](order, since)];
  if (eta !== null) parts.push(`It should arrive in about ${plural(eta)}${order.payment_status === 'PENDING' ? ' once it is paid' : ''}.`);
  if (reason !== 'CANCELLED' && !(reason === 'ON_TIME' && eta === null)) parts.push(explanation);
  return parts.join(' ');
}

const WORDS = { PLACED: 'placed', ACCEPTED: 'being prepared', READY: 'ready', PICKED_UP: 'on the way' };

export function describeNone(active) {
  if (!active.length) return 'You have no active order right now. To ask about an earlier order, open it and ask from there.';
  const list = active.map(({ status, placed_at }) => `one placed at ${placed_at} is ${WORDS[status]}`).join(', ');
  return `You have ${active.length} active orders: ${list}. Open the order you mean and ask from there.`;
}
