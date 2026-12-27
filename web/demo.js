// Plays every actor of a rush through the public API. The board only shows what the server answered.
import { acceptOffer, createOrder, getOffers, getOrder, payDemo, sendLocation, setStatus } from './api.js';
import { CENTRE } from './city.js';

const PING_MS = 5000, POLL_MS = 2500, ORDER_MS = 8000;
const STEP_M = 70; // per ping, 50 km/h: a delivery then fits in a short visit
const IGNORES = 0.2; // some offers are left to run out, so the next rider gets them
const FAILURES = 5; // in a row, before the board says that the server is gone
const METRES_PER_DEGREE = 111_320;
const MENU = [['Paneer roll', 120], ['Masala dosa', 90], ['Chicken biryani', 220], ['Veg momos', 80], ['Filter coffee', 40], ['Egg noodles', 130]];

const pick = list => list[Math.floor(Math.random() * list.length)];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export function moveToward(from, to, metres) {
  const north = (to.lat - from.lat) * METRES_PER_DEGREE;
  const east = (to.lng - from.lng) * METRES_PER_DEGREE * Math.cos(from.lat * Math.PI / 180);
  const share = Math.min(1, metres / (Math.hypot(north, east) || 1));
  if (share === 1) return { lat: to.lat, lng: to.lng };
  return { lat: from.lat + (to.lat - from.lat) * share, lng: from.lng + (to.lng - from.lng) * share };
}

// Collect everything first, then deliver. That is what makes a shared trip shorter.
export function nextJob(orders, riderId) {
  const mine = [...orders.values()].filter(o => o.rider_id === riderId);
  return mine.find(o => o.status === 'READY') ?? mine.find(o => o.status === 'PICKED_UP');
}

// Kitchens cancel what nobody has collected, and riders hand over the rest. Otherwise the server would look for riders forever.
export function closingMoves({ orders, kitchens, riders }) {
  return [...orders.values()].flatMap(order => {
    if (order.status === 'PICKED_UP') return [[riders.get(order.rider_id), order.id, 'DELIVERED']];
    return ['PLACED', 'ACCEPTED', 'READY'].includes(order.status) ? [[kitchens.get(order.restaurant_id), order.id, 'CANCELLED']] : [];
  });
}

export function play({ board, render, signal, onTrouble }) {
  const seen = new Set();
  let failed = 0;

  // Null when the server refused or did not answer. A refusal such as 409 is a normal answer.
  async function attempt(work, tries = 1) {
    for (let i = 1; ; i++) {
      try {
        const result = await work();
        if (signal.aborted) return null; // stopped meanwhile, so the page must not say that it runs
        if (failed >= FAILURES) onTrouble(false);
        failed = 0;
        return result;
      } catch (error) {
        if (signal.aborted) return null;
        if (error.status < 500) return null;
        if (++failed === FAILURES) onTrouble(true);
        if (i >= tries) return null;
        await sleep(1000 * i);
      }
    }
  }

  function keep(order) {
    if (!order) return;
    // The answer to READY can arrive after a rider has already taken the order.
    if (board.orders.get(order.id)?.rider_id && !order.rider_id) return;
    board.orders.set(order.id, order);
    Object.assign(board.kitchens.get(order.restaurant_id) ?? {}, order.pickup);
    render();
  }

  async function repeat(ms, work) {
    while (!signal.aborted) await Promise.all([work(), sleep(ms)]);
  }

  async function serve() {
    const customer = pick([...board.customers.values()]), kitchen = pick([...board.kitchens.values()]);
    const [name, price] = pick(MENU), key = crypto.randomUUID();
    const body = { restaurant_id: kitchen.id, items: [{ name, qty: 1 + Math.floor(Math.random() * 3), price }] };
    const order = await attempt(() => createOrder(customer, key, body, signal), 3);
    if (!order) return;
    keep(order);
    await sleep(1500);
    if (!await attempt(() => payDemo(customer, order.id, signal), 3)) return;
    keep(await attempt(() => getOrder(customer, order.id, signal), 3));
    await sleep(4000 + Math.random() * 6000);
    keep(await attempt(() => setStatus(kitchen, order.id, 'READY', signal), 3)
      ?? await attempt(() => getOrder(customer, order.id, signal)));
  }

  async function ping(rider) {
    if (rider.silenced) return;
    const job = nextJob(board.orders, rider.id);
    const target = job && (job.status === 'READY' ? job.pickup : job.drop);
    const at = target ? moveToward(rider, target, STEP_M) : { lat: rider.lat, lng: rider.lng };
    // The pin moves only when the server has taken the ping.
    if (!await attempt(() => sendLocation(rider, at, signal))) return;
    Object.assign(rider, at);
    render();
    if (!target) return;
    const arrived = at.lat === target.lat && at.lng === target.lng;
    if (!arrived) {
      if (job.status === 'PICKED_UP') keep(await attempt(() => getOrder(rider, job.id, signal))); // the server's newest ETA
      return;
    }
    keep(await attempt(() => setStatus(rider, job.id, job.status === 'READY' ? 'PICKED_UP' : 'DELIVERED', signal))
      ?? await attempt(() => getOrder(rider, job.id, signal)));
  }

  async function answer(rider, offer) {
    if (Math.random() < IGNORES) return;
    await sleep(2500);
    if (signal.aborted || rider.silenced) return;
    if (await attempt(() => acceptOffer(rider, offer.offer_id, signal), 3)) keep(await attempt(() => getOrder(rider, offer.order_id, signal), 3));
  }

  // A silenced rider still sees offers but does not answer, so the board can show the offer running out.
  async function poll(rider) {
    const reply = await attempt(() => getOffers(rider, signal));
    for (const offer of reply?.offers ?? []) {
      if (seen.has(offer.offer_id)) continue;
      seen.add(offer.offer_id);
      board.offers.set(offer.order_id, { ...offer, rider_id: rider.id });
      render();
      answer(rider, offer);
    }
  }

  async function ride(rider) {
    await sleep(Math.random() * POLL_MS); // spreads the requests
    if (signal.aborted) return;
    await Promise.all([repeat(PING_MS, () => ping(rider)), repeat(POLL_MS, () => poll(rider))]);
  }

  for (const rider of board.riders.values()) {
    const angle = Math.random() * 2 * Math.PI, metres = 1000 * Math.sqrt(Math.random());
    rider.lat = CENTRE.lat + metres * Math.cos(angle) / METRES_PER_DEGREE;
    rider.lng = CENTRE.lng + metres * Math.sin(angle) / (METRES_PER_DEGREE * Math.cos(CENTRE.lat * Math.PI / 180));
    ride(rider);
  }
  repeat(ORDER_MS, async () => { serve(); });
}
