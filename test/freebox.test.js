import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseSim } from '../scripts/freebox.js';

test('reads the table of the judges\' run', () => {
  const text = '\ndelivered 75/75, highest load 2/2, took 40 s\n│ ping    │ 995   │ 399 │ 1716 │ 2703 │\n│ read    │ 113   │ 173 │ 212  │ 624  │\n\nPASS: zero double assignment';
  assert.deepEqual(parseSim(text), { pass: true, delivered: '75/75', requests: 1108, p95: { ping: 1716, read: 212 } });
  assert.equal(parseSim(text.replace('PASS', 'FAIL')).pass, false);
});
