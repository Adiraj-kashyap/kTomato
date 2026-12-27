import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eta } from '../../../src/modules/tracking/eta.js';

const now = new Date('2026-12-27T12:00:00Z');
const minutesAgo = m => new Date(now - m * 60000);
// Along a meridian 0.01 degrees is 1112 m, so 1557 m of road: 255 s at 22 km/h, 1121 s at 5 km/h.
const order = (status, extra) => ({
  status, rider_id: null, prep_minutes: 15, accepted_at: null,
  pickup_lat: 0, pickup_lng: 0, drop_lat: 0.01, drop_lng: 0, ...extra,
});
const assigned = { rider_id: 'r' };
const at = (lat, speedKmh) => ({ lat, lng: 0, speedKmh });

const TABLE = [
  // phase, order, rider, expected seconds
  ['placed: 900 prep + 180 + 120 + 255', order('PLACED'), null, 1455],
  ['accepted 5 min ago', order('ACCEPTED', { accepted_at: minutesAgo(5) }), null, 1155],
  ['overdue kitchen adds 5 min', order('ACCEPTED', { accepted_at: minutesAgo(40) }), null, 855],
  ['ready, no rider', order('READY'), null, 555],
  ['ready, rider 1.1 km away, speed unknown', order('READY', assigned), at(-0.01), 630],
  ['ready, rider 1.1 km away at 44 km/h', order('READY', assigned), at(-0.01, 44), 502],
  ['ready, rider waiting at the restaurant', order('READY', assigned), at(0, 0), 375],
  ['ready, assigned, position lost', order('READY', assigned), null, 555],
  ['picked up, 22 km/h', order('PICKED_UP', assigned), at(0, 22), 315],
  ['picked up, 44 km/h', order('PICKED_UP', assigned), at(0, 44), 187],
  ['picked up, standing still counts as 5 km/h', order('PICKED_UP', assigned), at(0, 0), 1181],
  ['picked up, position lost: whole trip', order('PICKED_UP', assigned), null, 315],
  ['picked up, at the door', order('PICKED_UP', assigned), at(0.01, 22), 60],
];
for (const [name, o, rider, expected] of TABLE) {
  test(name, () => {
    const got = eta({ order: o, rider, now });
    assert.ok(Number.isInteger(got) && Math.abs(got - expected) <= 1, `${got}, expected ${expected}`);
  });
}

test('falls as the rider approaches', () => {
  const etas = [0, 0.0025, 0.005, 0.0095].map(lat => eta({ order: order('PICKED_UP', assigned), rider: at(lat, 20), now }));
  for (let i = 1; i < etas.length; i++) assert.ok(etas[i] < etas[i - 1], etas.join());
});

test('null once finished', () => {
  for (const s of ['DELIVERED', 'CANCELLED']) assert.equal(eta({ order: order(s, assigned), rider: at(0), now }), null);
});
