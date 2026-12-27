import { test } from 'node:test';
import assert from 'node:assert/strict';
import { delayReason } from '../../../src/modules/support/delay.js';

const now = new Date('2026-12-27T12:00:00Z');
const ago = s => new Date(now - s * 1000);
// Pickup and drop are the same point, so the first ETA is 900 prep + 180 + 120 = 1200 s.
const order = extra => ({
  status: 'PLACED', payment_status: 'PAID', rider_id: null, prep_minutes: 15,
  pickup_lat: 0, pickup_lng: 0, drop_lat: 0, drop_lng: 0, created_at: ago(60),
  accepted_at: null, ready_at: null, assigned_at: null, picked_up_at: null, delivered_at: null, cancelled_at: null,
  ...extra,
});
const events = (...types) => types.map(type => ({ type, data: {}, at: now }));
const ready = extra => order({ status: 'READY', created_at: ago(1000), accepted_at: ago(900), ready_at: ago(30), ...extra });
const assigned = s => ready({ ready_at: ago(s), assigned_at: ago(s), accepted_at: ago(s + 300), rider_id: 'r' });
const moving = extra => order({
  status: 'PICKED_UP', rider_id: 'r', created_at: ago(1501), accepted_at: ago(1500), ready_at: ago(1000),
  assigned_at: ago(900), picked_up_at: ago(800), ...extra,
});
const seen = s => ({ lastSeenAt: ago(s) });
const unpaid = s => order({ payment_status: 'PENDING', created_at: ago(s) });

const TABLE = [
  // name, order, events, rider, reason, late_by_seconds
  ['cancelled wins over all', order({ status: 'CANCELLED', cancelled_at: now, accepted_at: ago(9999) }), [], null, 'CANCELLED', 0],
  ['unpaid 180 s', unpaid(180), [], null, 'ON_TIME', 0],
  ['unpaid 181 s', unpaid(181), [], null, 'PAYMENT_PENDING', 1],
  ['paid but not accepted', order({ created_at: ago(999) }), [], null, 'ON_TIME', 0],
  ['cooking for exactly the plan', order({ status: 'ACCEPTED', accepted_at: ago(900) }), [], null, 'ON_TIME', 0],
  ['cooking too long', order({ status: 'ACCEPTED', accepted_at: ago(960) }), [], null, 'KITCHEN_SLOW', 60],
  ['cooked too long, ready now', ready({ accepted_at: ago(1000), ready_at: ago(40) }), [], null, 'KITCHEN_SLOW', 60],
  ['ready 60 s, no offer', ready({ ready_at: ago(60) }), [], null, 'ON_TIME', 0],
  ['ready 90 s, no offer', ready({ ready_at: ago(90) }), [], null, 'NO_RIDER_AVAILABLE', 30],
  ['ready 90 s, one offer open', ready({ ready_at: ago(90) }), events('OFFERED'), null, 'ON_TIME', 0],
  ['one offer expired', ready({ ready_at: ago(90) }), events('OFFERED', 'OFFER_EXPIRED'), null, 'ON_TIME', 0],
  ['one expired, one declined', ready({ ready_at: ago(90) }),
    events('OFFERED', 'OFFER_EXPIRED', 'OFFERED', 'OFFER_DECLINED'), null, 'RIDERS_NOT_RESPONDING', 90],
  ['rider seen 60 s ago', assigned(100), events('OFFERED'), seen(60), 'ON_TIME', 0],
  ['rider seen 75 s ago', assigned(100), events('OFFERED'), seen(75), 'RIDER_SILENT', 15],
  ['no position, just assigned', assigned(20), events('OFFERED'), null, 'ON_TIME', 0],
  ['no position, assigned 100 s ago', assigned(100), events('OFFERED'), null, 'RIDER_SILENT', 40],
  ['assigned exactly 10 min', assigned(600), events('OFFERED'), seen(1), 'ON_TIME', 0],
  ['assigned 11 min', assigned(660), events('OFFERED'), seen(1), 'RIDER_LATE_TO_PICKUP', 60],
  ['trip 300 s past the first ETA', moving({ created_at: ago(1500) }), events('OFFERED'), seen(1), 'ON_TIME', 0],
  ['trip 301 s past the first ETA', moving(), events('OFFERED'), seen(1), 'LONG_TRIP', 301],
  ['delivered in time stays on time', moving({ status: 'DELIVERED', delivered_at: ago(400) }), events('OFFERED'), null, 'ON_TIME', 0],
  ['delivered late', moving({ status: 'DELIVERED', delivered_at: now }), events('OFFERED'), null, 'LONG_TRIP', 301],
];
for (const [name, o, ev, rider, reason, late] of TABLE) {
  test(`${name}: ${reason}`, () => {
    const got = delayReason({ order: o, events: ev, rider, now });
    assert.equal(got.reason, reason);
    assert.equal(got.late_by_seconds, late);
    assert.equal(got.evidence.length, reason === 'ON_TIME' ? 0 : 1);
  });
}

test('evidence states the numbers', () => {
  const got = delayReason({ order: unpaid(200), events: [], rider: null, now });
  assert.deepEqual(got.evidence, ['unpaid for 200 s']);
});
