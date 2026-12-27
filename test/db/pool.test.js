import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../helpers.js';

// BEGIN travels together with the first query, so these fail if a query could ever run outside its transaction.
test('a transaction that fails, at the first query or later, leaves nothing behind', async (t) => {
  const db = openDb(t);
  const table = `pool_test_${process.pid}`;
  await db.query(`CREATE TABLE ${table} (n int PRIMARY KEY)`);
  try {
    const insert = (client, n) => client.query(`INSERT INTO ${table} VALUES ($1)`, [n]);
    await assert.rejects(db.tx((client) => client.query('SELECT 1/0')), { code: '22012' });
    await assert.rejects(db.tx(async (client) => { await insert(client, 1); throw new Error('rule'); }), /rule/);
    await assert.rejects(db.tx(async (client) => { await insert(client, 2); await insert(client, 2); }), { code: '23505' });
    await assert.rejects(db.tx(async () => { throw new Error('no query at all'); }), /no query/);
    assert.deepEqual(await db.query(`SELECT n FROM ${table}`), []);
    assert.equal((await db.tx((client) => insert(client, 3))).length, 0);
    assert.deepEqual(await db.query(`SELECT n FROM ${table}`), [{ n: 3 }]);
  } finally {
    await db.query(`DROP TABLE ${table}`);
  }
});

test('the first query already runs inside the transaction', async (t) => {
  const db = openDb(t);
  const ids = await db.tx(async (client) => [
    await client.query('SELECT txid_current() AS id'), await client.query('SELECT txid_current() AS id'),
  ]);
  assert.deepEqual(ids[0], ids[1]);
});
