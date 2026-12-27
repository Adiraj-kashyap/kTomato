import { eta } from '../tracking/eta.js';

const seconds = (from, to) => (to - from) / 1000;
const count = (events, type) => events.filter(e => e.type === type).length;

// Each rule returns null, or [seconds past its limit, ...evidence]. The first match wins.
const RULES = [
  ['CANCELLED', ({ order }) => order.status === 'CANCELLED'
    ? [0, `cancelled at ${order.cancelled_at.toISOString()}`] : null],

  ['PAYMENT_PENDING', ({ order, now }) => {
    const waited = seconds(order.created_at, now);
    return order.status === 'PLACED' && order.payment_status === 'PENDING' && waited > 180
      ? [waited - 180, `unpaid for ${Math.round(waited)} s`] : null;
  }],

  ['KITCHEN_SLOW', ({ order, now }) => {
    if (!order.accepted_at) return null;
    const took = seconds(order.accepted_at, order.ready_at ?? now);
    return took > order.prep_minutes * 60
      ? [took - order.prep_minutes * 60, `preparation ${order.ready_at ? 'took' : 'has taken'} ${Math.round(took)} s, planned ${order.prep_minutes * 60} s`]
      : null;
  }],

  ['NO_RIDER_AVAILABLE', ({ order, events, now }) => {
    if (order.status !== 'READY' || order.rider_id || count(events, 'OFFERED')) return null;
    const waited = seconds(order.ready_at, now);
    return waited > 60 ? [waited - 60, `ready for ${Math.round(waited)} s, no offer made`] : null;
  }],

  ['RIDERS_NOT_RESPONDING', ({ order, events, now }) => {
    const expired = count(events, 'OFFER_EXPIRED');
    const declined = count(events, 'OFFER_DECLINED');
    return expired + declined >= 2
      ? [seconds(order.ready_at, order.assigned_at ?? now), `${expired} offers expired, ${declined} declined`] : null;
  }],

  ['RIDER_SILENT', ({ order, rider, now }) => {
    if (!order.rider_id || order.status === 'DELIVERED') return null;
    // The position lives in Redis and may be gone, so silence is then counted from the assignment.
    const silent = seconds(rider?.lastSeenAt ?? order.assigned_at, now);
    return silent > 60 ? [silent - 60, `no rider position for ${Math.round(silent)} s`] : null;
  }],

  ['RIDER_LATE_TO_PICKUP', ({ order, now }) => {
    if (order.status !== 'READY' || !order.rider_id) return null;
    const waited = seconds(order.assigned_at, now);
    return waited > 600 ? [waited - 600, `assigned ${Math.round(waited)} s ago, not picked up`] : null;
  }],

  ['LONG_TRIP', ({ order, now }) => {
    if (!order.picked_up_at) return null;
    // The first ETA is what the customer saw when the order was placed.
    const placed = { ...order, status: 'PLACED', accepted_at: null };
    const promised = eta({ order: placed, rider: null, now: order.created_at });
    const taken = seconds(order.created_at, order.delivered_at ?? now);
    return taken - promised > 300
      ? [taken - promised, `first estimate ${promised} s, ${Math.round(taken)} s since the order was placed`] : null;
  }],
];

export function delayReason(input) {
  for (const [reason, rule] of RULES) {
    const match = rule(input);
    if (match) return { reason, late_by_seconds: Math.round(match[0]), evidence: match.slice(1) };
  }
  return { reason: 'ON_TIME', late_by_seconds: 0, evidence: [] };
}
