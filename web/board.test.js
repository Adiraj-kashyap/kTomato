// Run with: node --test web/board.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { riderState, rushOver, threads, ticketLine } from './board.js';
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
