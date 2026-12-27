import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mayHaveOffer, noteOffer } from '../../../src/modules/riders/offerHint.js';

// Stands in for Postgres: each query waits until the test answers it with a list of riders.
function fakeDb() {
  const waiting = [];
  return {
    waiting,
    query: () => new Promise((resolve, reject) => waiting.push({ answer: (...ids) => resolve(ids.map((rider_id) => ({ rider_id }))), fail: reject })),
  };
}

test('many polls at once share one query, and the next ones need none', async () => {
  const db = fakeDb();
  const polls = ['a', 'b', 'c'].map((id) => mayHaveOffer(db, id));
  db.waiting[0].answer('b');
  assert.deepEqual(await Promise.all(polls), [false, true, false]);
  assert.equal(await mayHaveOffer(db, 'a'), false);
  assert.equal(db.waiting.length, 1);
});

test('a new offer is seen at once, also when a query that missed it is still running', async () => {
  const db = fakeDb();
  const poll = mayHaveOffer(db, 'a');
  noteOffer(db, 'a');
  db.waiting[0].answer();
  assert.equal(await poll, true);
  noteOffer(db, 'b');
  assert.equal(await mayHaveOffer(db, 'b'), true);
});

test('an offer from another process is seen when the list expires', async (t) => {
  let now = 5000;
  t.mock.method(performance, 'now', () => now);
  const db = fakeDb();
  const first = mayHaveOffer(db, 'a');
  db.waiting[0].answer();
  assert.equal(await first, false);
  now += 1000;
  const second = mayHaveOffer(db, 'a');
  db.waiting[1].answer('a');
  assert.equal(await second, true);
});

test('a failed query is reported and the next poll asks again', async () => {
  const db = fakeDb();
  const failed = mayHaveOffer(db, 'a');
  db.waiting[0].fail(new Error('down'));
  await assert.rejects(failed, /down/);
  const next = mayHaveOffer(db, 'a');
  db.waiting[1].answer('a');
  assert.equal(await next, true);
});
