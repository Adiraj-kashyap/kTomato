// What the board knows, and the sentences and lines worked out from it. No DOM and no network here.
// riders:   id -> { id, token, no, silenced, lat?, lng? }
// kitchens: id -> { id, token, no, lat?, lng? }
// customers: id -> { id, token, no }
// orders:   id -> order JSON from the API
// offers:   order id -> { offer_id, rider_id, expires_at }

export const board = { riders: new Map(), kitchens: new Map(), customers: new Map(), orders: new Map(), offers: new Map() };

export function clear() {
  for (const map of Object.values(board)) map.clear();
}

const placed = p => p?.lat != null && p?.lng != null;

export function openOffer({ offers }, order, now) {
  const offer = offers.get(order.id);
  return order.status === 'READY' && !order.rider_id && offer && Date.parse(offer.expires_at) > now ? offer : null;
}

export function ticketLine(state, order, now) {
  const name = id => `rider ${state.riders.get(id)?.no ?? id?.slice(0, 4) ?? 'unknown'}`;
  switch (order.status) {
    case 'PLACED': return order.payment_status === 'PAID' ? 'Paid, waiting for the kitchen' : 'Waiting for payment';
    case 'ACCEPTED': return 'Cooking';
    case 'READY': {
      if (order.rider_id) return `Taken by ${name(order.rider_id)}, on the way to collect`;
      const offer = openOffer(state, order, now);
      if (!offer) return 'Looking for the nearest rider';
      return `Offered to ${name(offer.rider_id)}, ${Math.ceil((Date.parse(offer.expires_at) - now) / 1000)} s left`;
    }
    case 'PICKED_UP': {
      if (!order.eta_at) return `On the way with ${name(order.rider_id)}`;
      const minutes = Math.ceil((Date.parse(order.eta_at) - now) / 60_000);
      return `On the way with ${name(order.rider_id)}, ${minutes > 0 ? `${minutes} min left` : 'due now'}`;
    }
    case 'DELIVERED': return `Delivered by ${name(order.rider_id)}`;
    case 'CANCELLED': return 'Cancelled';
    default: return order.status;
  }
}

export function riderState(state, riderId, now) {
  let result = 'idle';
  for (const order of state.orders.values()) {
    if (order.rider_id === riderId && ['READY', 'PICKED_UP'].includes(order.status)) return 'job';
    if (openOffer(state, order, now)?.rider_id === riderId) result = 'offered';
  }
  return result;
}

// One thread per live order: kitchen to rider until pickup, then door to rider.
// The id stays the same when an offer is accepted, so the thread changes colour instead of being redrawn.
export function threads(state, now) {
  const result = [];
  for (const order of state.orders.values()) {
    const collected = order.status === 'PICKED_UP';
    const riderId = collected || order.status === 'READY'
      ? order.rider_id ?? openOffer(state, order, now)?.rider_id : null;
    const from = collected ? order.drop : order.pickup;
    if (!placed(from) || !placed(state.riders.get(riderId))) continue;
    result.push({ id: `${order.id}:${riderId}:${collected}`, from, riderId, collected, kind: order.rider_id ? 'job' : 'offered' });
  }
  return result;
}

export const onMap = people => [...people.values()].filter(placed);

// A forgotten tab must not load the server: a rush lasts 5 minutes, or 30 s once the tab is hidden.
export const rushOver = ({ startedAt, hiddenAt }, now) =>
  now - startedAt > 300_000 || (hiddenAt > 0 && now - hiddenAt > 30_000);
