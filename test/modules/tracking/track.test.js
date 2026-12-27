import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { keys } from '../../../src/redis.js';
import { createGateway } from '../../../src/modules/tracking/gateway.js';
import { publishOrder } from '../../../src/modules/tracking/publisher.js';
import { toMessage } from '../../../src/modules/tracking/state.js';
import { dispatchOrder } from '../../../src/modules/dispatch/service.js';
import { sleep, until, worldOn } from '../../dispatchWorld.js';
import { bearer, openApp } from '../../helpers.js';

const newWorld = worldOn(5);

async function world(t, counts, options) {
  const w = await newWorld(t, counts, options);
  const base = await w.app.listen({ host: '127.0.0.1', port: 0 });
  const track = async (id, who, { query = '', headers = who ? bearer(who.token) : {} } = {}) => {
    const ctl = new AbortController();
    const res = await fetch(`${base}/api/orders/${id}/track${query}`, { headers, signal: ctl.signal });
    const stream = { res, text: '', events: [], ended: false, close: () => ctl.abort() };
    if (res.status !== 200) return { ...stream, body: await res.json() };
    (async () => {
      for await (const chunk of res.body) {
        stream.text += Buffer.from(chunk).toString();
        stream.events = stream.text.split('\n\n').slice(0, -1).filter((f) => f.startsWith('id:')).map((f) => JSON.parse(f.split('\ndata: ')[1]));
      }
      stream.ended = true;
    })().catch(() => {});
    await until(() => stream.events.length, 'the snapshot', 2000);
    return stream;
  };
  const assigned = async () => {
    const id = await w.ready();
    await dispatchOrder(w.deps, { orderId: id });
    const offer = await w.liveOffer(id);
    assert.equal((await w.answer(w.riders.find((r) => r.id === offer.rider_id), offer)).statusCode, 200);
    return id;
  };
  const ping = (lat, lng = 80.24, rider = w.rider) => w.post(`/api/riders/${rider.id}/location`, rider, { lat, lng });
  w.beforeClose(() => w.app.server.closeAllConnections()); // fetch keeps spare sockets, which would delay closing by 4 s
  return { ...w, track, assigned, ping, gateway: w.app.gateway };
}
const next = (s, check, what) => until(() => s.events.find(check), what, 2000);

test('snapshot, status, location with a falling ETA, then the server closes the stream', async (t) => {
  const w = await world(t);
  const id = await w.assigned();
  const s = await w.track(id, w.customer);
  assert.match(s.res.headers.get('content-type'), /^text\/event-stream/);
  assert.equal(s.res.headers.get('x-accel-buffering'), 'no');
  assert.equal(s.events[0].type, 'snapshot');
  await w.move(id, 'PICKED_UP', w.rider);
  assert.equal((await next(s, (e) => e.status === 'PICKED_UP', 'PICKED_UP')).type, 'status');
  const etas = [];
  for (const lat of [12.97, 12.98, 12.989]) {
    await w.ping(lat);
    const e = await next(s, (x) => x.type === 'location' && x.rider.lat === lat, 'location');
    etas.push(e.eta_seconds);
    await sleep(100);
  }
  assert.ok(etas[2] < etas[0], etas.join());
  await w.move(id, 'DELIVERED', w.rider);
  const last = await next(s, (e) => e.status === 'DELIVERED', 'DELIVERED');
  assert.deepEqual([last.eta_seconds, last.eta_at, last.rider.lat], [null, null, null]);
  await until(() => s.ended, 'the end of the stream');
  await until(() => w.gateway.groups.size === 0, 'an empty map');
  for (const e of s.events) assert.deepEqual(Object.keys(e), ['type', 'order_id', 'status', 'rider', 'eta_seconds', 'eta_at', 'at']);
  assert.deepEqual([...s.text.matchAll(/^id: (\d+)$/gm)].map((m) => Number(m[1])), s.events.map((_, i) => i + 1));
  const again = await w.track(id, w.customer);
  await until(() => again.ended, 'a finished order closes after its snapshot');
});

test('payment and accept reach a viewer who came early', async (t) => {
  const w = await world(t);
  const { id } = (await w.app.inject({ method: 'POST', url: '/api/orders', headers: { ...bearer(w.customer.token), 'idempotency-key': 'a' },
    payload: { restaurant_id: w.restaurant.id, items: [{ name: 'Dosa', qty: 1, price: 100 }] } })).json();
  const s = await w.track(id, w.customer);
  assert.deepEqual([s.events[0].status, s.events[0].rider], ['PLACED', null]);
  await w.db.query("UPDATE orders SET payment_status = 'PAID' WHERE id = $1", [id]);
  for (const status of ['ACCEPTED', 'READY']) {
    await w.move(id, status);
    await next(s, (e) => e.status === status, status);
  }
  await dispatchOrder(w.deps, { orderId: id });
  await w.answer(w.rider, await w.liveOffer(id));
  assert.equal((await next(s, (e) => e.rider, 'the rider')).rider.id, w.rider.id);
  s.close();
});

test('strangers get 403, no token 401, and nothing stays subscribed', async (t) => {
  const w = await world(t, { customers: 2, riders: 2 });
  const id = await w.assigned();
  const { rider_id } = await w.order(id);
  const stranger = w.riders.find((r) => r.id !== rider_id);
  assert.equal((await w.track(id, stranger)).res.status, 403);
  assert.equal((await w.track(id, null)).res.status, 401);
  assert.equal((await w.track(id, null, { query: '?token=nonsense' })).res.status, 401);
  assert.equal((await w.track(randomUUID(), w.customer)).res.status, 404);
  assert.equal((await w.track('x', w.customer)).res.status, 400);
  await until(() => w.gateway.groups.size === 0, 'an empty map');
});

test('the token may be in the URL, the id in capitals. One subscription serves all, the last viewer ends it', async (t) => {
  const w = await world(t);
  const id = await w.assigned();
  const subscribe = t.mock.method(w.redis.subscriber, 'subscribe');
  const subscribers = async () => (await w.redis.commands.pubsub('NUMSUB', keys.orderChannel(id)))[1];
  const a = await w.track(id.toUpperCase(), null, { query: `?token=${w.customer.token}` });
  const b = await w.track(id, w.rider);
  assert.equal(subscribe.mock.callCount(), 1);
  a.close();
  await until(() => w.gateway.groups.get(id)?.viewers.size === 1, 'one viewer');
  await w.ping(12.975);
  await next(b, (e) => e.rider.lat === 12.975, 'location for the other viewer');
  b.close();
  await until(() => w.gateway.groups.size === 0, 'an empty map');
  await until(async () => await subscribers() === 0, 'no subscription');
});

test('a ping reaches every order the rider carries, asks Postgres nothing', async (t) => {
  const w = await world(t);
  const streams = [];
  for (const id of [await w.assigned(), await w.assigned()]) streams.push(await w.track(id, w.customer));
  const query = t.mock.method(w.db, 'query');
  await w.ping(12.976);
  for (const s of streams) await next(s, (e) => e.type === 'location', 'location');
  assert.equal(query.mock.callCount(), 0);
  streams.forEach((s) => s.close());
});

test('after Redis lost its data, pickup or the next tick brings the live position back', async (t) => {
  const w = await world(t);
  const id = await w.assigned();
  const s = await w.track(id, w.customer);
  await w.redis.commands.del(keys.riderOrders(w.rider.id));
  await w.gateway.tick();
  await w.ping(12.975);
  await next(s, (e) => e.type === 'location' && e.rider.lat === 12.975, 'a location after the tick');
  await w.redis.commands.del(keys.riderOrders(w.rider.id));
  await w.move(id, 'PICKED_UP', w.rider);
  await w.ping(12.976);
  await next(s, (e) => e.type === 'location' && e.rider.lat === 12.976, 'a location after pickup');
});

test('a ping of a rider who does not have the order is not shown to its customer', async (t) => {
  const w = await world(t, { riders: 2 });
  const id = await w.assigned();
  const { rider_id } = await w.order(id);
  const other = w.riders.find((r) => r.id !== rider_id);
  await w.redis.commands.sadd(keys.riderOrders(other.id), id); // an entry that was never removed
  const s = await w.track(id, w.customer);
  await w.ping(12.98, 80.24, other);
  await sleep(100);
  assert.equal(s.events.length, 1);
  s.close();
});

test('a late copy of an older status does not replace a newer one', async (t) => {
  const w = await world(t);
  const id = await w.assigned();
  const old = await w.order(id);
  const s = await w.track(id, w.customer);
  await publishOrder(w.deps, { ...old, rider_id: null }); // READY, from before the accept
  await w.move(id, 'PICKED_UP', w.rider);
  await next(s, (e) => e.status === 'PICKED_UP', 'PICKED_UP');
  await publishOrder(w.deps, old);
  await w.ping(12.98);
  assert.equal((await next(s, (e) => e.type === 'location', 'location')).status, 'PICKED_UP');
  assert.deepEqual(s.events.map((e) => [e.status, e.rider?.id]), [['READY', w.rider.id], ['PICKED_UP', w.rider.id], ['PICKED_UP', w.rider.id]]);
  s.close();
});

test('tick sends a heartbeat, an eta only when quiet, and a status whose message was lost', async (t) => {
  const w = await world(t);
  const id = await w.assigned();
  const s = await w.track(id, w.customer);
  await w.gateway.tick();
  await next(s, (e) => e.type === 'eta', 'eta');
  assert.match(s.text, /: hb\n\n/);
  await w.ping(12.98);
  await next(s, (e) => e.type === 'location', 'location');
  await w.gateway.tick();
  await sleep(100);
  assert.equal(s.events.filter((e) => e.type === 'eta').length, 1);
  await w.ping(12.985); // not quiet, and still the lost status must go out
  await next(s, (e) => e.rider.lat === 12.985, 'location');
  await w.db.query("UPDATE orders SET status = 'PICKED_UP', picked_up_at = now() WHERE id = $1", [id]);
  await w.gateway.tick();
  assert.equal((await next(s, (e) => e.status === 'PICKED_UP', 'the lost status')).type, 'status');
  await w.ping(12.987);
  assert.equal((await next(s, (e) => e.rider.lat === 12.987, 'location after the lost status')).status, 'PICKED_UP');
  s.close();
});

test('a stream survives a lost Redis connection', async (t) => {
  const w = await world(t);
  const id = await w.assigned();
  const s = await w.track(id, w.customer);
  w.redis.subscriber.disconnect(true); // drops the connection, then connects again
  await until(() => w.redis.subscriber.status === 'close' || w.redis.subscriber.status === 'reconnecting', 'the drop');
  await until(async () => (await w.redis.commands.pubsub('NUMSUB', keys.orderChannel(id)))[1] === 1, 'the subscription again');
  await w.ping(12.981);
  await next(s, (e) => e.rider.lat === 12.981, 'location after the reconnect');
  s.close();
});

test('the order JSON has the live rider, and hides the position once delivered', async (t) => {
  const w = await world(t);
  const id = await w.assigned();
  await w.ping(12.975);
  const read = async () => (await w.app.inject({ url: `/api/orders/${id}`, headers: bearer(w.customer.token) })).json();
  const order = await read();
  assert.deepEqual({ ...order.rider, updated_at: 0 }, { id: w.rider.id, lat: 12.975, lng: 80.24, updated_at: 0, online: true });
  assert.ok(Date.now() - Date.parse(order.rider.updated_at) < 5000);
  await w.move(id, 'PICKED_UP', w.rider);
  await w.move(id, 'DELIVERED', w.rider);
  assert.equal((await read()).rider.lat, null);
});

test('Redis down: the snapshot still arrives, and closing the app ends open streams', async (t) => {
  t.mock.method(console, 'error', () => {});
  const up = await world(t);
  const id = await up.ready();
  const broken = await openApp(t, { databaseUrl: up.config.databaseUrl, redisUrl: 'redis://127.0.0.1:1' });
  const base = await broken.app.listen({ host: '127.0.0.1', port: 0 });
  const res = await fetch(`${base}/api/orders/${id}/track`, { headers: bearer(up.customer.token) });
  const reader = res.body.getReader();
  assert.match(Buffer.from((await reader.read()).value).toString(), /"type":"snapshot"/);
  await broken.app.close();
  assert.equal((await reader.read()).done, true);
});

// ---- the gateway alone, with a response that can be slow

const base = { id: randomUUID(), rider_id: 'r', prep_minutes: 15, accepted_at: 0, pickup_lat: 0, pickup_lng: 0, drop_lat: 0.01, drop_lng: 0 };
const row = (status) => ({ ...base, status });
const at = (status, lat) => toMessage('status', row(status), { lat, lng: 0, speedKmh: 20 });
function slowViewer() {
  const subscriber = Object.assign(new EventEmitter(), { subscribe: async () => {}, unsubscribe: async () => {} });
  const gateway = createGateway({ redis: { subscriber } });
  const res = Object.assign(new EventEmitter(), { sent: [], full: false, write(f) { this.sent.push(f); return !this.full; }, end(f) { if (f) this.sent.push(f); this.emit('close'); } });
  const viewer = gateway.join(base.id, res);
  const publish = (message) => subscriber.emit('message', keys.orderChannel(base.id), JSON.stringify(message));
  const lats = () => res.sent.map((f) => JSON.parse(f.split('\ndata: ')[1]).rider?.lat);
  return { gateway, res, viewer, publish, lats };
}

test('a change between subscribing and the snapshot is held, then sent after it', () => {
  const { gateway, res, viewer, publish } = slowViewer();
  publish(at('PICKED_UP', 1));
  assert.equal(res.sent.length, 0);
  gateway.open(viewer, at('READY', 0), row('READY'));
  assert.deepEqual(res.sent.map((f) => JSON.parse(f.split('\ndata: ')[1]).status), ['READY', 'PICKED_UP']);
  publish({ type: 'location', rider: { id: 'r', lat: 2, lng: 0, speedKmh: null } }); // the older row must not win
  assert.deepEqual([res.sent.length, JSON.parse(res.sent[2].split('\ndata: ')[1]).status], [3, 'PICKED_UP']);
  gateway.close();
});

test('a slow viewer gets only the newest message after the drain, and the end at once', () => {
  const { gateway, res, viewer, publish, lats } = slowViewer();
  gateway.open(viewer, at('PICKED_UP', 0), row('PICKED_UP'));
  res.full = true;
  for (const lat of [1, 2, 3, 4]) publish(at('PICKED_UP', lat));
  assert.deepEqual(lats(), [0, 1]);
  res.full = false;
  res.emit('drain');
  assert.deepEqual(lats(), [0, 1, 4]);
  res.full = true;
  publish(at('PICKED_UP', 5));
  publish(toMessage('status', { ...base, status: 'DELIVERED' }, null));
  assert.equal(res.sent.length, 5);
  assert.equal(gateway.groups.size, 0);
  publish(at('PICKED_UP', 6));
  assert.equal(res.sent.length, 5);
  gateway.close();
});
