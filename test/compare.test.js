import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compare, percentile, pickWinner, report } from '../scripts/compare.js';

test('percentile uses the nearest rank', () => {
  const values = Array.from({ length: 100 }, (_, i) => 100 - i);
  assert.equal(percentile(values, 0.5), 50);
  assert.equal(percentile(values, 0.95), 95);
});

test('a winner must win every round', () => {
  assert.equal(pickWinner([{ a: 1, b: 2 }, { a: 1, b: 3 }]), 'a');
  assert.equal(pickWinner([{ a: 1, b: 2 }, { a: 3, b: 2 }]), null);
});

test('compare stores the run and report shows it', async () => {
  const root = mkdtempSync(join(tmpdir(), 'evidence-'));
  try {
    const dir = join(root, 'E99-demo');
    mkdirSync(dir);
    const wait = (ms) => () => new Promise((done) => setTimeout(done, ms));
    const run = await compare({ dir, inUse: 'slow', where: 'test', calls: 3, rounds: 2, variants: { slow: wait(60), fast: () => {} } });
    assert.equal(run.winner, 'fast');
    assert.equal(JSON.parse(readFileSync(join(dir, 'runs.jsonl'), 'utf8')).ms.slow.p95, run.ms.slow.p95);
    assert.equal(report(root).length, 2);
    assert.match(readFileSync(join(root, 'RESULTS.md'), 'utf8'), /slow .* in use/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
