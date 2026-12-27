export const STATES = Object.freeze(['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED']);

const paid = order => order.payment_status === 'PAID' ? null : 'PAYMENT_REQUIRED';
const hasRider = order => order.rider_id ? null : 'NO_RIDER';
const always = () => null;

const TRANSITIONS = Object.freeze([
  { from: 'PLACED', to: 'ACCEPTED', roles: ['restaurant'], guard: paid },
  // Harmless repeat: payment may have accepted the order first. When check() returns null and
  // order.status === to, the caller must return the order as it is: no update, no event.
  { from: 'ACCEPTED', to: 'ACCEPTED', roles: ['restaurant'], guard: always },
  { from: 'ACCEPTED', to: 'READY', roles: ['restaurant'], guard: always },
  { from: 'READY', to: 'PICKED_UP', roles: ['rider'], guard: hasRider },
  { from: 'PICKED_UP', to: 'DELIVERED', roles: ['rider'], guard: always },
  { from: 'PLACED', to: 'CANCELLED', roles: ['customer', 'restaurant'], guard: always },
  { from: 'ACCEPTED', to: 'CANCELLED', roles: ['customer', 'restaurant'], guard: always },
  { from: 'READY', to: 'CANCELLED', roles: ['restaurant'], guard: always },
].map(Object.freeze));

const OWNER_COLUMN = { customer: 'customer_id', restaurant: 'restaurant_id', rider: 'rider_id' };

// An admin has no column of their own. They can place orders, so those count as theirs.
export const ownerColumn = role => OWNER_COLUMN[role] ?? 'customer_id';

export const isParty = (order, actor) =>
  actor.role === 'admin' || (Boolean(actor.id) && order[OWNER_COLUMN[actor.role]] === actor.id);

export function check(order, to, actor) {
  // Ownership comes first, so a stranger cannot learn the order's state from the error code.
  if (!isParty(order, actor)) return 'FORBIDDEN';
  const move = TRANSITIONS.find(t => t.from === order.status && t.to === to);
  if (!move) return 'ILLEGAL_TRANSITION';
  if (actor.role !== 'admin' && !move.roles.includes(actor.role)) {
    // A customer may cancel, only not this late. That is about the state (409), not about who they are (403).
    const tooLate = TRANSITIONS.some(t => t.to === to && t.roles.includes(actor.role));
    return tooLate ? 'ILLEGAL_TRANSITION' : 'FORBIDDEN';
  }
  return move.guard(order);
}
