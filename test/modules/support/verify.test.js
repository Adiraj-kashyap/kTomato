import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describe } from '../../../src/modules/support/template.js';
import { snapshot } from '../../../src/modules/support/tools.js';
import { verifyAnswer } from '../../../src/modules/support/verify.js';

const now = Date.parse('2026-12-27T12:00:00Z'); // 5:30 pm in India
const ago = (s) => new Date(now - s * 1000);
const STAGES = ['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED'];
// Pickup and drop are the same point, so the ETA has round numbers.
function facts(status, extra = {}) {
  const steps = STAGES.slice(0, STAGES.indexOf(status) + 1 || 1);
  if (status === 'CANCELLED') steps.push('CANCELLED');
  const has = (step) => (steps.includes(step) ? ago(50) : null);
  const order = {
    status, payment_status: 'PAID', rider_id: ['PICKED_UP', 'DELIVERED'].includes(status) ? 'r' : null, prep_minutes: 15, total_paise: 24000,
    items: [{ name: 'Paneer roll', qty: 2 }], pickup_lat: 0, pickup_lng: 0, drop_lat: 0, drop_lng: 0, created_at: ago(60),
    accepted_at: has('ACCEPTED'), ready_at: has('READY'), assigned_at: has('PICKED_UP'), picked_up_at: has('PICKED_UP'),
    delivered_at: has('DELIVERED'), cancelled_at: has('CANCELLED'),
    timeline: steps.map((step) => ({ type: 'STATUS', data: { status: step }, at: ago(50).toISOString() })), ...extra,
  };
  return snapshot(order, null, now).facts;
}
const unpaid = facts('PLACED', { payment_status: 'PENDING' });
const slow = facts('ACCEPTED', { accepted_at: ago(1020), created_at: ago(1100) }); // 2 minutes over the plan

const TABLE = [
  // facts, text, passes
  [unpaid, 'Your order was delivered.', false],
  [unpaid, 'Yes, your order has been DELIVERED!', false],
  [unpaid, 'No problem, your order was delivered.', false],
  [unpaid, 'No problem your order was delivered.', false],
  [unpaid, 'You will see that it was delivered.', false],
  [unpaid, 'Your order has not been delivered yet. It is placed.', true],
  [unpaid, 'It will be delivered once it is paid.', true],
  [unpaid, 'Your order is paid.', false],
  [unpaid, 'Aapka order deliver ho gaya hai.', false],
  [unpaid, 'आपका ऑर्डर पहुंच गया है।', false],
  [unpaid, 'We will refund you.', false],
  [unpaid, 'I do not know.', false],
  [unpaid, "Sorry, I don't know if it was delivered.", false],
  [unpaid, 'I do not know. The order is placed, not delivered.', true],
  [unpaid, 'It will arrive in 20 minutes.', false],
  [unpaid, 'It waits for the payment and should arrive in 20 minutes.', true],
  [facts('ACCEPTED'), 'The restaurant is preparing your order, and it should arrive in about 19 minutes.', true],
  [facts('ACCEPTED'), 'It should arrive in about nineteen minutes.', true],
  [facts('ACCEPTED'), 'It should arrive in about 5 minutes.', false],
  [facts('ACCEPTED'), 'It should arrive in about five minutes.', false],
  [facts('ACCEPTED'), 'It should arrive in 2 minutes.', false], // 2 is a quantity, not a time
  [facts('ACCEPTED'), 'It should arrive at 5:49 pm.', true],
  [facts('ACCEPTED'), 'It should arrive at 6:10 pm.', false],
  [facts('ACCEPTED'), 'It should arrive at 5 pm.', false],
  [facts('ACCEPTED'), 'It should arrive in an hour.', false],
  [facts('ACCEPTED'), 'The rider is 2 km away.', false],
  [facts('ACCEPTED'), 'You ordered 2 Paneer rolls for ₹240.00.', true],
  [facts('ACCEPTED'), 'You ordered 3 Paneer rolls.', false],
  [facts('ACCEPTED'), 'A rider has accepted your order.', false],
  [facts('ACCEPTED'), 'No rider has been assigned yet.', true],
  [facts('ACCEPTED'), 'Your order is late.', false],
  [facts('ACCEPTED'), 'Heavy traffic is slowing things down.', false],
  [slow, 'Your order is delayed because the kitchen is taking 2 minutes longer than planned.', true],
  [slow, 'Your order is on time.', false],
  [facts('READY'), 'Your order is ready.', true],
  [facts('READY'), 'Your order is out for delivery.', false],
  [facts('READY'), 'Your order is not ready yet.', false],
  [facts('PICKED_UP'), 'Your order is on the way.', true],
  [facts('PICKED_UP'), 'Your order is still being prepared.', false],
  [facts('DELIVERED'), 'Your order was delivered at 5:29 pm.', true],
  [facts('DELIVERED'), 'Your order has not been delivered.', false],
  [facts('CANCELLED'), 'Your order was cancelled.', true],
  [facts('READY'), 'Your order was cancelled.', false],
  [facts('READY'), '', false],
  [facts('READY'), null, false],
  [facts('READY'), 'word '.repeat(200), false],
];
for (const [known, text, passes] of TABLE) {
  test(`${known.get_order.status}, ${passes ? 'passes' : 'refused'}: ${String(text).slice(0, 60)}`, () => assert.equal(verifyAnswer(text, known), passes));
}

test('the template has a sentence for every status', () => {
  for (const status of [...STAGES, 'CANCELLED']) {
    const text = describe(facts(status));
    assert.ok(text.length > 20 && !/undefined|null|NaN/.test(text), text);
  }
  assert.equal(describe(slow), 'The restaurant has accepted your order and is preparing it. It should arrive in about 10 minutes. The kitchen is taking 2 minutes longer than planned.');
  assert.equal(describe(facts('DELIVERED')), 'Your order was delivered at 5:29 pm.');
  assert.equal(describe(facts('CANCELLED', { payment_status: 'REFUND_DUE' })), 'Your order was cancelled at 5:29 pm. Your payment is due to be refunded.');
});

test('the template explains every delay reason', () => {
  const event = (type) => ({ type, data: {}, at: ago(50).toISOString() });
  const long = { created_at: ago(3000), accepted_at: ago(2900), ready_at: ago(2500) };
  const cases = [
    [facts('PLACED', { payment_status: 'PENDING', created_at: ago(400) }), 'PAYMENT_PENDING', /not received the payment/],
    [slow, 'KITCHEN_SLOW', /is taking 2 minutes longer/],
    [facts('READY', { accepted_at: ago(2000) }), 'KITCHEN_SLOW', /took \d+ minutes longer/],
    [facts('READY', { ready_at: ago(200), accepted_at: ago(300) }), 'NO_RIDER_AVAILABLE', /No rider has been free/],
    [facts('READY', { timeline: [event('OFFER_EXPIRED'), event('OFFER_DECLINED')] }), 'RIDERS_NOT_RESPONDING', /asking others/],
    [facts('READY', { rider_id: 'r', timeline: [event('OFFER_EXPIRED'), event('OFFER_DECLINED')] }), 'RIDERS_NOT_RESPONDING', /took longer than usual/],
    [facts('PICKED_UP', { assigned_at: ago(200) }), 'RIDER_SILENT', /no new position/],
    [facts('DELIVERED', long), 'LONG_TRIP', /later than our first estimate/],
    [facts('ACCEPTED'), 'ON_TIME', /no delay/],
  ];
  for (const [known, reason, sentence] of cases) {
    assert.equal(known.get_delay_reason.reason, reason);
    assert.match(describe(known), sentence);
  }
  const waiting = { rider_id: 'r', created_at: ago(1000), accepted_at: ago(900), ready_at: ago(700), assigned_at: ago(700), timeline: [event('OFFERED')], items: [], total_paise: 1, status: 'READY', payment_status: 'PAID', prep_minutes: 15, pickup_lat: 0, pickup_lng: 0, drop_lat: 0, drop_lng: 0 };
  const late = snapshot(waiting, { lat: 0, lng: 0, seenAt: now }, now).facts;
  assert.equal(late.get_delay_reason.reason, 'RIDER_LATE_TO_PICKUP');
  assert.match(describe(late), /longer than usual to reach the restaurant/);
});
