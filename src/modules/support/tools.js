import { eta } from '../tracking/eta.js';
import { delayReason } from './delay.js';
import { explainDelay } from './template.js';

const clock = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });
const timeOf = (date) => clock.format(new Date(date));
const minutes = (seconds) => Math.max(1, Math.round(seconds / 60));
const SHOWN = new Set(['STATUS', 'PAYMENT', 'ASSIGNED']);

export const summary = (order) => ({
  status: order.status,
  payment_status: order.payment_status,
  has_rider: order.rider_id !== null,
  total_rupees: order.total_paise / 100,
  items: order.items.map(({ name, qty }) => ({ name, qty })),
  placed_at: timeOf(order.created_at),
});

// One snapshot, so the answer, the status and the ETA cannot contradict each other.
// position comes from livePositions().
export function snapshot(order, position, now = Date.now()) {
  const eta_seconds = eta({ order, rider: position, now });
  const delay = delayReason({ order, events: order.timeline, rider: position && { lastSeenAt: position.seenAt }, now });
  const late = delay.late_by_seconds ? minutes(delay.late_by_seconds) : 0;
  const facts = {
    get_order: summary(order),
    get_order_timeline: order.timeline.filter(({ type }) => SHOWN.has(type)).map(({ type, data, at }) => ({ event: data.status ?? type, at: timeOf(at) })),
    get_delivery_eta: eta_seconds === null
      ? { eta_minutes: null, arrives_at: null }
      : { eta_minutes: minutes(eta_seconds), arrives_at: timeOf(now + eta_seconds * 1000) },
    get_delay_reason: { reason: delay.reason, late_by_minutes: late, explanation: explainDelay(order, delay.reason, late) },
  };
  return { eta_seconds, delay_reason: delay.reason, facts };
}

const tool = (name, description) => ({ type: 'function', function: { name, description, parameters: { type: 'object', properties: {} } } });

// No parameters: the server binds the order and the user, so no prompt can reach another customer's order.
export const TOOLS = [
  tool('get_order', 'Current status, payment, items and total of the order the customer asks about'),
  tool('get_order_timeline', 'What happened to this order so far, with Indian clock times'),
  tool('get_delivery_eta', 'When this order should arrive'),
  tool('get_delay_reason', 'Whether this order is late, by how much, and why'),
  tool('list_my_active_orders', 'All unfinished orders of this customer'),
];
