import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { makePlan, moveToward, readOptions, seededRandom, simulate } from '../scripts/simulate.js';
import { sign } from '../src/modules/payments/provider.js';

const metres = (a, b) => Math.hypot(a.lat - b.lat, (a.lng - b.lng) * Math.cos((a.lat * Math.PI) / 180)) * 111_320;
// 320 times faster: a 5 s ping becomes 15.6 ms, the shortest wait Windows timers can keep.
const fast = (ms) => new Promise((done) => setTimeout(done, ms / 320));

test('a rider moves the asked distance on the line and stops at the target', () => {
  const from = { lat: 12.97, lng: 80.22 }, to = { lat: 12.98, lng: 80.24 };
  const next = moveToward(from, to, 50);
  assert.ok(Math.abs(metres(from, next) - 50) < 0.1);
  assert.ok(Math.abs((next.lat - from.lat) / (to.lat - from.lat) - (next.lng - from.lng) / (to.lng - from.lng)) < 1e-9);
  assert.deepEqual(moveToward(from, to, 1e6), to);
  assert.deepEqual(moveToward(to, to, 0), to);
});

test('the same seed gives the same plan, another seed does not', () => {
  const size = { riders: 100, orders: 200 };
  assert.deepEqual(makePlan({ ...size, seed: 7 }), makePlan({ ...size, seed: 7 }));
  assert.notDeepEqual(makePlan({ ...size, seed: 7 }), makePlan({ ...size, seed: 8 }));
  const random = seededRandom(1);
  const mean = Array.from({ length: 10_000 }, random).reduce((a, b) => a + b) / 10_000;
  assert.ok(Math.abs(mean - 0.5) < 0.02);
});

test('the plan has 10% ignoring riders, 20 to 35 km/h, all within 1 km', () => {
  const plan = makePlan({ riders: 100, orders: 200, seed: 1 });
  assert.equal(plan.riders.filter((r) => r.ignores).length, 10);
  assert.ok(plan.riders.every((r) => r.speedKmh >= 20 && r.speedKmh <= 35));
  assert.ok([...plan.riders.map((r) => r.at), ...plan.orders.map((o) => o.drop)].every((p) => metres(plan.near, p) < 1001));
});

test('the signature matches the contract', () => {
  const hex = createHmac('sha256', 'secret').update('1700000000.{"a":1}').digest('hex');
  assert.equal(sign('{"a":1}', 'secret', 1700000000), `t=1700000000,v1=${hex}`);
});

test('bad options are refused', () => {
  assert.deepEqual(readOptions(['--riders', '5']), { base: 'http://localhost:3000', riders: 5, orders: 200, seed: 1 });
  for (const bad of [['--riders', '0'], ['--riders', '501'], ['--orders', 'x'], ['--seed', '1.5'], ['--nope']]) assert.throws(() => readOptions(bad));
});

// A small stand-in for the API. It offers each READY order to one rider at a time.
// `loseReplies`: the first accept, READY, PICKED_UP and DELIVERED work, but answer 500, and taken offers stay listed.
// `noOffers`: nobody is ever offered anything.
function fakeApi({ secret, loseReplies = false, noOffers = false }) {
  const orders = new Map(), riders = [], pings = new Map(), lost = new Set(), accepts = [];
  const next = { ACCEPTED: 'READY', READY: 'PICKED_UP', PICKED_UP: 'DELIVERED' };
  let turn = 0, pickup;
  const offerNext = (order) => {
    if (order.rider_id || noOffers) return;
    order.offer = { offer_id: `f${++turn}`, order_id: order.id, rider: riders[turn % riders.length].id };
    setTimeout(offerNext, 100, order).unref();
  };
  const reply = (kind, body) => {
    if (!loseReplies || lost.has(kind)) return [200, body];
    lost.add(kind);
    return [500, { error: { code: 'INTERNAL' } }];
  };
  const people = (prefix, count) => Array.from({ length: count }, (_, i) => ({ id: `${prefix}${i}`, token: `${prefix}${i}` }));
  const routes = {
    'POST /api/eval/actors': ({ body }) => {
      pickup = { lat: body.near.lat + 0.002, lng: body.near.lng };
      riders.push(...people('r', body.riders));
      return [200, { riders, restaurants: people('s', body.restaurants), customers: people('c', body.customers) }];
    },
    'POST /api/orders': ({ body, req }) => {
      if (!req.headers['idempotency-key']) return [400, {}];
      const id = `o${orders.size}`;
      const order = { id, status: 'PLACED', total: body.items[0].qty * body.items[0].price, rider_id: null, pickup, drop: body.drop };
      orders.set(id, order);
      return [201, order];
    },
    'POST /api/payments/webhook': ({ body, raw, req }) => {
      const [, t, v1] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(req.headers['x-signature']);
      if (createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex') !== v1) return [401, {}];
      const order = orders.get(body.data.order_id);
      if (body.data.amount !== order.total) return [422, {}];
      order.status = 'ACCEPTED';
      return [200, { received: true, duplicate: false }];
    },
    'POST /api/orders/:id/status': ({ id, body, who }) => {
      const order = orders.get(id);
      if (body.status === 'ACCEPTED' && order.status === 'ACCEPTED') return [200, order];
      if (next[order.status] !== body.status) return [409, {}];
      if (body.status !== 'READY') {
        if (who !== order.rider_id) return [403, {}];
        const target = body.status === 'PICKED_UP' ? order.pickup : order.drop;
        assert.ok(metres(pings.get(who).at(-1), target) < 1, `${body.status} away from the target`);
      }
      order.status = body.status;
      if (body.status === 'READY') offerNext(order);
      return reply(body.status, order);
    },
    'GET /api/orders/:id': ({ id, who }) => {
      const order = orders.get(id);
      return who.startsWith('r') && who !== order.rider_id ? [403, {}] : [200, order];
    },
    'POST /api/riders/:id/location': ({ id, body }) => {
      pings.set(id, [...(pings.get(id) ?? []), body]);
      return [200, { ok: true }];
    },
    'GET /api/riders/:id/offers': ({ id }) => [200, { offers: [...orders.values()].filter((o) => (loseReplies || !o.rider_id) && o.offer?.rider === id).map((o) => o.offer) }],
    'POST /api/riders/:id/offers/:offer/accept': ({ id, offer }) => {
      const order = [...orders.values()].find((o) => o.offer?.offer_id === offer);
      if (!order || order.rider_id) return [409, {}];
      order.rider_id = id;
      accepts.push(id);
      return reply('accept', { offer_id: offer, order_id: order.id, status: 'ACCEPTED' });
    },
  };
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const [, , group, id, action, offer, last] = req.url.split('/');
    const known = routes[`${req.method} ${req.url}`]
      ?? routes[`${req.method} /api/${group}/:id${action ? `/${action}` : ''}${offer ? `/:offer/${last}` : ''}`];
    let status = 500, body = {};
    try {
      [status, body] = known({ req, raw, id, offer, body: raw && JSON.parse(raw), who: req.headers.authorization?.slice(7) });
    } catch (err) {
      problems.push(err);
    }
    res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
  });
  const problems = [];
  return { server, orders, pings, accepts, problems };
}

async function runAgainst(options, sizes) {
  const api = fakeApi({ secret: 's3', ...options });
  await new Promise((done) => api.server.listen(0, '127.0.0.1', done));
  const lines = [];
  try {
    const base = `http://127.0.0.1:${api.server.address().port}/`;
    const result = await simulate({ base, seed: 3, secret: 's3', sleep: fast, log: (l) => lines.push(l), ...sizes });
    return { ...api, result, lines };
  } finally {
    api.server.closeAllConnections();
    api.server.close();
  }
}

test('every order is delivered at a real speed, and ignoring riders take none', { timeout: 60_000 }, async () => {
  const { result, lines, pings, accepts, problems } = await runAgainst({}, { riders: 10, orders: 12 });
  assert.deepEqual(problems, []);
  assert.equal(result.delivered, 12);
  assert.equal(result.failed, 0);
  assert.ok(!accepts.includes('r0'), 'rider 0 is the 10% that ignores offers');
  assert.ok(pings.get('r0').length > 1, 'an ignoring rider still pings');
  assert.match(lines.at(-1), /delivered 12,/);
  const steps = [...pings.values()].flatMap((p) => p.slice(1).map((point, i) => metres(p[i], point)));
  assert.ok(Math.max(...steps) > 20 && Math.max(...steps) < (35 / 3.6) * 5 + 1);
});

test('lost replies do not lose orders or count them twice', { timeout: 60_000 }, async () => {
  const { result, problems } = await runAgainst({ loseReplies: true }, { riders: 5, orders: 4 });
  assert.deepEqual(problems, []);
  assert.deepEqual([result.delivered, result.failed, result.ready, result.pickedUp], [4, 0, 4, 4]);
  for (const label of ['accept 500', 'READY 500', 'PICKED_UP 500', 'DELIVERED 500']) assert.equal(result.failures[label], 1);
});

test('an order whose payment is refused counts as failed, and the run ends', { timeout: 60_000 }, async () => {
  const { result } = await runAgainst({}, { riders: 1, orders: 1, secret: 'wrong' });
  assert.deepEqual([result.delivered, result.failed, result.failures['webhook 401']], [0, 1, 1]);
});

test('the run ends when no order moves for 10 minutes', { timeout: 60_000 }, async () => {
  const { result, lines } = await runAgainst({ noOffers: true }, { riders: 1, orders: 1 });
  assert.deepEqual([result.ready, result.delivered], [1, 0]);
  assert.match(lines.at(-1), /^Stopped/);
});
