import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stepMarks } from './rolesView.js';

test('the steps show what is done, and a cancelled order shows only that', () => {
  assert.deepEqual(stepMarks('READY').map((s) => s.mark), ['done', 'done', 'now', '', '']);
  assert.deepEqual(stepMarks('CANCELLED'), [{ name: 'CANCELLED', mark: 'now' }]);
});
