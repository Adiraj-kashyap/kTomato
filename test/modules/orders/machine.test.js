import { test } from 'node:test';
import assert from 'node:assert/strict';
import { check } from '../../../src/modules/orders/machine.js';

const STATES = ['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED'];
const LEGAL = {
  'PLACED>ACCEPTED': ['restaurant'],
  'ACCEPTED>ACCEPTED': ['restaurant'],
  'ACCEPTED>READY': ['restaurant'],
  'READY>PICKED_UP': ['rider'],
  'PICKED_UP>DELIVERED': ['rider'],
  'PLACED>CANCELLED': ['customer', 'restaurant'],
  'ACCEPTED>CANCELLED': ['customer', 'restaurant'],
  'READY>CANCELLED': ['restaurant'],
};
const order = (status, extra) => ({
  status, payment_status: 'PAID', customer_id: 'c', restaurant_id: 's', rider_id: 'r', ...extra,
});
const ACTORS = { customer: 'c', restaurant: 's', rider: 'r' };

for (const from of STATES) for (const to of STATES) {
  test(`${from} to ${to}`, () => {
    const roles = LEGAL[`${from}>${to}`];
    assert.equal(check(order(from), to, { id: 'a', role: 'admin' }), roles ? null : 'ILLEGAL_TRANSITION');
    for (const [role, id] of Object.entries(ACTORS)) {
      const tooLate = from === 'READY' && to === 'CANCELLED' && role === 'customer';
      const expected = !roles || tooLate ? 'ILLEGAL_TRANSITION' : roles.includes(role) ? null : 'FORBIDDEN';
      assert.equal(check(order(from), to, { id, role }), expected, role);
      assert.equal(check(order(from), to, { id: 'stranger', role }), 'FORBIDDEN', `other ${role}`);
    }
  });
}

test('accepting needs payment, also for an admin', () => {
  const unpaid = order('PLACED', { payment_status: 'PENDING', rider_id: null });
  assert.equal(check(unpaid, 'ACCEPTED', { id: 's', role: 'restaurant' }), 'PAYMENT_REQUIRED');
  assert.equal(check(unpaid, 'ACCEPTED', { id: 'a', role: 'admin' }), 'PAYMENT_REQUIRED');
  assert.equal(check(unpaid, 'CANCELLED', { id: 'c', role: 'customer' }), null);
});

test('pickup needs an assigned rider', () => {
  const waiting = order('READY', { rider_id: null });
  assert.equal(check(waiting, 'PICKED_UP', { id: 'a', role: 'admin' }), 'NO_RIDER');
  assert.equal(check(waiting, 'PICKED_UP', { id: 'r', role: 'rider' }), 'FORBIDDEN');
  assert.equal(check(waiting, 'PICKED_UP', { id: null, role: 'rider' }), 'FORBIDDEN');
});

test('unknown states and roles are refused', () => {
  assert.equal(check(order('PLACED'), 'EATEN', { id: 'a', role: 'admin' }), 'ILLEGAL_TRANSITION');
  assert.equal(check(order('PLACED'), 'CANCELLED', { id: undefined, role: 'ghost' }), 'FORBIDDEN');
});
