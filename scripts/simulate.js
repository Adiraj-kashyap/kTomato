// Riders who really move: they ride to the restaurant, then to the customer, using only the public API.
//   npm run simulate -- --base http://localhost:3000 --riders 100 --orders 200 --seed 1
// Needs PAYMENT_WEBHOOK_SECRET, and EVAL_ENABLED=true on the server.
import { createHmac, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const PING_MS = 5000;
const REPORT_MS = 10_000;
const ORDER_EVERY_MS = 1000;
const IGNORE_SHARE = 0.1;
const ATTEMPTS = 5;
const STALLED_REPORTS = 60; // 10 minutes. The longest possible ride, 2 km at 20 km/h, takes 6.
const METRES_PER_DEGREE = 111_320;

// mulberry32: Math.random cannot be seeded.
export function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

export function moveToward(from, to, metres) {
  const north = (to.lat - from.lat) * METRES_PER_DEGREE;
  const east = (to.lng - from.lng) * METRES_PER_DEGREE * Math.cos((from.lat * Math.PI) / 180);
  const distance = Math.hypot(north, east);
  if (distance <= metres) return { lat: to.lat, lng: to.lng };
  const share = metres / distance;
  return { lat: from.lat + (to.lat - from.lat) * share, lng: from.lng + (to.lng - from.lng) * share };
}

export function sign(rawBody, secret, seconds) {
  return `t=${seconds},v1=${createHmac('sha256', secret).update(`${seconds}.${rawBody}`).digest('hex')}`;
}

function pointNear(random, center) {
  const angle = random() * 2 * Math.PI;
  const metres = 1000 * Math.sqrt(random()); // the root spreads points evenly over the circle
  const lat = center.lat + (metres * Math.cos(angle)) / METRES_PER_DEGREE;
  const lng = center.lng + (metres * Math.sin(angle)) / (METRES_PER_DEGREE * Math.cos((center.lat * Math.PI) / 180));
  return { lat, lng };
}

// Every random choice is made here, before any request, so network timing cannot change it.
export function makePlan({ riders, orders, seed }) {
  const random = seededRandom(seed);
  const near = { lat: 12.9 + random() * 0.2, lng: 80.1 + random() * 0.2 };
  return {
    near,
    riders: Array.from({ length: riders }, (_, i) => ({
      at: pointNear(random, near),
      speedKmh: 20 + random() * 15,
      startMs: random() * PING_MS,
      ignores: i < Math.round(riders * IGNORE_SHARE),
    })),
    orders: Array.from({ length: orders }, () => ({
      customer: random(), restaurant: random(), qty: 1 + Math.floor(random() * 3), drop: pointNear(random, near),
    })),
  };
}

// Repeats on network errors, 5xx and 429. Each caller copes with a request that worked but lost its reply.
function client({ base, sleep, failures }) {
  return async (label, method, path, { token, headers, body, raw } = {}) => {
    for (let attempt = 1; ; attempt++) {
      let status = 0, reply = null, retryAfter = 0;
      try {
        const res = await fetch(base + path, {
          method,
          headers: {
            ...((body || raw) && { 'Content-Type': 'application/json' }),
            ...(token && { Authorization: `Bearer ${token}` }),
            ...headers,
          },
          body: raw ?? (body && JSON.stringify(body)),
          signal: AbortSignal.timeout(15_000),
        });
        status = res.status;
        retryAfter = Number(res.headers.get('retry-after')) || 0;
        reply = await res.json();
      } catch {
        if (status < 400) status = 0; // no reply, or half of one
      }
      if (status >= 200 && status < 300) return { ok: true, status, body: reply };
      failures[`${label} ${status}`] = (failures[`${label} ${status}`] ?? 0) + 1;
      const repeatable = status === 0 || status >= 500 || status === 429;
      if (!repeatable || attempt === ATTEMPTS) return { ok: false, status, body: reply };
      await sleep(Math.max(retryAfter, attempt) * 1000);
    }
  };
}

async function placeOrder(sim, plan) {
  const { call, actors, stats } = sim;
  const customer = actors.customers[Math.floor(plan.customer * actors.customers.length)];
  const restaurant = actors.restaurants[Math.floor(plan.restaurant * actors.restaurants.length)];
  const { ok, body: order } = await call('create', 'POST', '/api/orders', {
    token: customer.token,
    headers: { 'Idempotency-Key': randomUUID() },
    body: { restaurant_id: restaurant.id, items: [{ name: 'Dosa', qty: plan.qty, price: 120 }], drop: plan.drop },
  });
  if (!ok) return void stats.failed++;
  const raw = JSON.stringify({ id: `evt_${randomUUID()}`, type: 'payment.succeeded', data: { order_id: order.id, amount: order.total } });
  await call('webhook', 'POST', '/api/payments/webhook', {
    raw, headers: { 'X-Signature': sign(raw, sim.secret, Math.floor(Date.now() / 1000)) },
  });
  const path = `/api/orders/${order.id}`;
  let last;
  for (const status of ['ACCEPTED', 'READY']) last = await call(status, 'POST', `${path}/status`, { token: restaurant.token, body: { status } });
  // A refused READY may be the repeat of one that worked, so ask what the order really is.
  if (!last.ok) last = await call('read', 'GET', path, { token: restaurant.token });
  if (['READY', 'PICKED_UP', 'DELIVERED'].includes(last.body?.status)) stats.ready++;
  else stats.failed++;
}

async function takeOffers(sim, rider) {
  const { call } = sim;
  const { body } = await call('offers', 'GET', `/api/riders/${rider.id}/offers`, rider);
  for (const offer of body?.offers ?? []) {
    const accepted = await call('accept', 'POST', `/api/riders/${rider.id}/offers/${offer.offer_id}/accept`, rider);
    // 409 can mean an earlier try worked and its reply was lost. The order says who owns it, and where to deliver.
    if (!accepted.ok && accepted.status !== 409) continue;
    const { ok, body: order } = await call('read', 'GET', `/api/orders/${offer.order_id}`, rider);
    // An outdated list can show an offer again after this rider took it, or even delivered it.
    const isNew = ok && order.status === 'READY' && !rider.jobs.some((job) => job.id === order.id);
    if (isNew && order.rider_id === rider.id) rider.jobs.push(order);
  }
}

async function finishLeg(sim, rider, job) {
  const { call, stats } = sim;
  const path = `/api/orders/${job.id}`;
  const status = job.status === 'READY' ? 'PICKED_UP' : 'DELIVERED';
  let result = await call(status, 'POST', `${path}/status`, { token: rider.token, body: { status } });
  if (!result.ok) result = await call('read', 'GET', path, rider);
  if (!result.ok || result.body.status === job.status) return; // try again on the next ping
  job.status = result.body.status;
  if (job.status === 'PICKED_UP') return void stats.pickedUp++;
  rider.jobs.shift();
  if (job.status === 'DELIVERED') stats.delivered++;
  else stats.failed++;
}

async function pingOnce(sim, rider) {
  const job = rider.jobs[0];
  const target = job && (job.status === 'READY' ? job.pickup : job.drop);
  if (target) rider.at = moveToward(rider.at, target, (rider.speedKmh / 3.6) * (PING_MS / 1000));
  await sim.call('ping', 'POST', `/api/riders/${rider.id}/location`, { token: rider.token, body: rider.at });
  if (target && rider.at.lat === target.lat && rider.at.lng === target.lng) await finishLeg(sim, rider, job);
  if (!rider.ignores) await takeOffers(sim, rider);
}

async function ride(sim, rider) {
  await sim.sleep(rider.startMs);
  // Waiting beside the requests, not after them, keeps the ping rate and the speed honest.
  while (!sim.stopped) await Promise.all([pingOnce(sim, rider), sim.sleep(PING_MS)]);
}

async function reportUntilDone(sim, total, log) {
  const { stats, failures, riders } = sim;
  let before = '', stalled = 0;
  for (let seconds = REPORT_MS / 1000; !sim.stopped; seconds += REPORT_MS / 1000) {
    await sim.sleep(REPORT_MS);
    const progress = `ready ${stats.ready}/${total}, picked up ${stats.pickedUp}, delivered ${stats.delivered}, failed ${stats.failed}`;
    const calls = Object.values(failures).reduce((a, b) => a + b, 0);
    log(`${seconds} s: ${progress}, busy riders ${riders.filter((r) => r.jobs.length).length}/${riders.length}, refused or failed calls ${calls}`);
    if (stats.delivered + stats.failed >= total) return;
    stalled = progress === before ? stalled + 1 : 0;
    if (stalled === STALLED_REPORTS) return log('Stopped: no order moved for 10 minutes');
    before = progress;
  }
}

export async function simulate({ base, riders, orders, seed, secret, sleep = wait, log = console.log }) {
  if (!secret) throw new Error('PAYMENT_WEBHOOK_SECRET is not set');
  const plan = makePlan({ riders, orders, seed });
  const stats = { ready: 0, pickedUp: 0, delivered: 0, failed: 0 };
  const failures = {};
  const call = client({ base: base.replace(/\/+$/, ''), sleep, failures });
  const created = await call('actors', 'POST', '/api/eval/actors', {
    body: { riders, restaurants: 10, customers: 50, near: plan.near, rider_capacity: 2 },
  });
  if (!created.ok) throw new Error(`Could not create actors at ${base}: status ${created.status}. Is EVAL_ENABLED=true?`);
  const actors = created.body;
  const fleet = plan.riders.map((r, i) => ({ ...r, ...actors.riders[i], jobs: [] }));
  const sim = { call, sleep, secret, stats, failures, actors, riders: fleet, stopped: false };
  log(`${riders} riders, ${orders} orders, seed ${seed}, against ${base}`);
  const work = [
    ...fleet.map((rider) => ride(sim, rider)),
    ...plan.orders.map(async (order, i) => {
      await sleep(i * ORDER_EVERY_MS);
      if (!sim.stopped) await placeOrder(sim, order);
    }),
  ];
  try {
    // The riders only stop after the report does, so they win this race only by throwing.
    await Promise.race([reportUntilDone(sim, orders, log), Promise.all(work)]);
  } finally {
    sim.stopped = true;
  }
  await Promise.all(work);
  return { ...stats, failures };
}

export function readOptions(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      base: { type: 'string', default: 'http://localhost:3000' },
      riders: { type: 'string', default: '100' },
      orders: { type: 'string', default: '200' },
      seed: { type: 'string', default: '1' },
    },
  });
  const whole = (name, min, max) => {
    const n = Number(values[name]);
    if (!Number.isInteger(n) || n < min || n > max) throw new Error(`--${name} must be a whole number from ${min} to ${max}`);
    return n;
  };
  return { base: values.base, riders: whole('riders', 1, 500), orders: whole('orders', 1, 10_000), seed: whole('seed', 0, 2 ** 32 - 1) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = readOptions(process.argv.slice(2));
    const result = await simulate({ ...options, secret: process.env.PAYMENT_WEBHOOK_SECRET });
    console.log(`Delivered ${result.delivered}/${options.orders}. Refused or failed calls:`, result.failures);
    process.exitCode = result.delivered === options.orders ? 0 : 1;
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}
