// Run with: node --test web/board.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { riderState, rushOver, threads, ticketLine } from './board.js';
import { closingMoves, moveToward, nextJob, play } from './demo.js';
import { countdown, streamLines } from './details.js';
import { CENTRE, SIZE, makeCity, toMap } from './city.js';

const now = Date.parse('2026-12-27T10:00:00Z');
const at = seconds => new Date(now + seconds * 1000).toISOString();
const spot = { lat: 12.97, lng: 80.22 };

function state(order, offer) {
  return {
    riders: new Map([['r1', { id: 'r1', no: 14, ...spot }]]),
    kitchens: new Map(),
    orders: new Map([['o1', { id: 'o1', pickup: spot, drop: CENTRE, rider_id: null, ...order }]]),
    offers: new Map(offer ? [['o1', offer]] : []),
  };
}
const line = s => ticketLine(s, s.orders.get('o1'), now);

test('an open offer counts down, marks the rider and strings a thread', () => {
  const s = state({ status: 'READY' }, { offer_id: 'f1', rider_id: 'r1', expires_at: at(21.4) });
  assert.equal(line(s), 'Offered to rider 14, 22 s left');
  assert.equal(riderState(s, 'r1', now), 'offered');
  assert.equal(threads(s, now)[0].kind, 'offered');
});

test('an expired offer leaves the rider idle and drops the thread', () => {
  const s = state({ status: 'READY' }, { offer_id: 'f1', rider_id: 'r1', expires_at: at(0) });
  assert.equal(line(s), 'Looking for the nearest rider');
  assert.equal(riderState(s, 'r1', now), 'idle');
  assert.deepEqual(threads(s, now), []);
});

test('accepting keeps the thread id, pickup moves it to the door', () => {
  const offered = state({ status: 'READY' }, { offer_id: 'f1', rider_id: 'r1', expires_at: at(9) });
  const taken = state({ status: 'READY', rider_id: 'r1' });
  const carried = state({ status: 'PICKED_UP', rider_id: 'r1', eta_at: at(90) });
  assert.equal(threads(offered, now)[0].id, threads(taken, now)[0].id);
  assert.equal(threads(taken, now)[0].kind, 'job');
  assert.equal(threads(carried, now)[0].from, CENTRE);
  assert.equal(line(carried), 'On the way with rider 14, 2 min left');
});

test('a finished order holds nobody', () => {
  const s = state({ status: 'DELIVERED', rider_id: 'r1' });
  assert.equal(riderState(s, 'r1', now), 'idle');
  assert.deepEqual(threads(s, now), []);
});

test('a seed always gives the same city, on the card and out of the river', () => {
  const { buildings, river } = makeCity(7);
  assert.deepEqual(makeCity(7).buildings, buildings);
  assert.ok(buildings.length > 200);
  for (const b of buildings) assert.ok(Math.abs(b.x) < SIZE / 2 && Math.abs(b.z - river(b.x)) >= 7);
});

test('one kilometre north is 50 units up the map', () => {
  const { x, z } = toMap({ lat: CENTRE.lat + 1000 / 111_320, lng: CENTRE.lng });
  assert.ok(Math.abs(x) < 1e-6 && Math.abs(z + 50) < 1e-6);
});

test('a rush ends after 5 minutes, or 30 s after the tab is hidden', () => {
  assert.equal(rushOver({ startedAt: now, hiddenAt: 0 }, now + 299_000), false);
  assert.equal(rushOver({ startedAt: now, hiddenAt: 0 }, now + 301_000), true);
  assert.equal(rushOver({ startedAt: now, hiddenAt: now + 10_000 }, now + 39_000), false);
  assert.equal(rushOver({ startedAt: now, hiddenAt: now + 10_000 }, now + 41_000), true);
});

test('a rider moves by the step and stops exactly at the target', () => {
  const to = { lat: spot.lat + 100 / 111_320, lng: spot.lng };
  const half = moveToward(spot, to, 50);
  assert.ok(Math.abs((half.lat - spot.lat) * 111_320 - 50) < 1e-6);
  assert.deepEqual(moveToward(half, to, 50.1), to);
  assert.deepEqual(moveToward(to, to, 50), to);
});

test('a rider collects every order before delivering', () => {
  const orders = new Map([
    ['a', { id: 'a', status: 'PICKED_UP', rider_id: 'r1' }], ['b', { id: 'b', status: 'READY', rider_id: 'r1' }],
    ['c', { id: 'c', status: 'READY', rider_id: 'r2' }],
  ]);
  assert.equal(nextJob(orders, 'r1').id, 'b');
  orders.delete('b');
  assert.equal(nextJob(orders, 'r1').id, 'a');
  assert.equal(nextJob(orders, 'r3'), undefined);
});

test('ending a rush leaves no open order behind', () => {
  const order = (id, status) => [id, { id, status, restaurant_id: 'k', rider_id: 'r1' }];
  const orders = new Map(['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED'].map((s, i) => order(`o${i}`, s)));
  const moves = closingMoves({ orders, kitchens: new Map([['k', 'kitchen']]), riders: new Map([['r1', 'rider']]) });
  assert.deepEqual(moves, [['kitchen', 'o0', 'CANCELLED'], ['kitchen', 'o1', 'CANCELLED'], ['kitchen', 'o2', 'CANCELLED'], ['rider', 'o3', 'DELIVERED']]);
});

test('the open ticket words the stream', () => {
  assert.equal(countdown(at(125), now), 'Arrives in 2 min 5 s');
  assert.equal(countdown(at(-5), now), 'Due now');
  const message = { status: 'PICKED_UP', rider: { id: 'r1', ...spot }, eta_at: at(60), at: at(-3) };
  assert.deepEqual(streamLines(message, () => 14, now), ['Rider 14 is at 12.9700, 80.2200', 'Arrives in 1 min 0 s', 'Last update 3 s ago']);
  assert.equal(streamLines({ ...message, status: 'DELIVERED' }, () => 14, now).length, 1);
});

test('an answer that arrives after the rush was stopped does not bring the rush back', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const late = [], trouble = [], rush = new AbortController();
  let down = true;
  t.mock.method(globalThis, 'fetch', () => (down ? Promise.reject(new TypeError('no server')) : new Promise(resolve => late.push(resolve))));
  const people = n => new Map(Array.from({ length: n }, (_, i) => [`p${i}`, { id: `p${i}`, token: 't' }]));
  const board = { riders: people(5), kitchens: people(1), customers: people(1), orders: new Map(), offers: new Map() };
  play({ board, render() {}, signal: rush.signal, onTrouble: gone => trouble.push(gone) });
  t.mock.timers.tick(2500);
  await settle();
  assert.deepEqual(trouble, [true]);
  down = false;
  t.mock.timers.tick(2500);
  await settle();
  assert.ok(late.length > 0);
  rush.abort();
  for (const resolve of late) resolve(Response.json({ ok: true, offers: [] }));
  await settle(); await settle();
  assert.deepEqual(trouble, [true]);
});
