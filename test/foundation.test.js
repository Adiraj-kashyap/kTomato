import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.js';
import { migrate } from '../src/db/migrate.js';
import { openApp, openDb, testApp } from './helpers.js';

const isEnvelope = (res, status, code) => {
  assert.equal(res.statusCode, status, res.body);
  const { error } = res.json();
  assert.equal(error.code, code);
  assert.equal(typeof error.message, 'string');
  assert.ok(Array.isArray(error.details));
  assert.ok(error.request_id);
  return error;
};

test('config lists every problem at once', () => {
  assert.throws(() => loadConfig({ PORT: 'x', JWT_SECRET: 'short' }), (err) =>
    ['PORT', 'DATABASE_URL', 'REDIS_URL', 'JWT_SECRET', 'PAYMENT_WEBHOOK_SECRET'].every((name) => err.message.includes(name)));
});

test('every failure uses the error envelope', async (t) => {
  const { app } = await testApp(t);
  app.get('/boom', async () => { throw new Error('secret detail'); });
  const body = { type: 'object', required: ['n'], additionalProperties: false, properties: { n: { type: 'integer' }, list: { type: 'array', items: { type: 'object', properties: { q: { type: 'integer' } } } } } };
  app.post('/echo', { schema: { body } }, async (req) => ({ body: req.body, raw: req.rawBody.toString() }));
  const post = (payload, type = 'application/json') => app.inject({ method: 'POST', url: '/echo', payload, headers: { 'content-type': type } });

  isEnvelope(await app.inject('/nope'), 404, 'NOT_FOUND');
  isEnvelope(await app.inject('/%zz'), 400, 'VALIDATION_ERROR');
  const boom = await app.inject('/boom');
  isEnvelope(boom, 500, 'INTERNAL');
  assert.ok(!boom.body.includes('secret detail'));

  isEnvelope(await post('{"n":'), 400, 'INVALID_JSON');
  isEnvelope(await post(''), 400, 'VALIDATION_ERROR');
  isEnvelope(await post('n=1', 'text/csv'), 415, 'VALIDATION_ERROR');
  assert.equal(isEnvelope(await post('{}'), 400, 'VALIDATION_ERROR').details[0].field, 'n');
  assert.equal(isEnvelope(await post('{"n":"5"}'), 400, 'VALIDATION_ERROR').details[0].field, 'n');
  assert.equal(isEnvelope(await post('{"n":1,"list":[{"q":"x"}]}'), 400, 'VALIDATION_ERROR').details[0].field, 'list.0.q');
  assert.equal(isEnvelope(await post('{"n":1,"extra":1}'), 400, 'VALIDATION_ERROR').details[0].field, 'extra');
  assert.deepEqual((await post('{ "n": 5 }')).json(), { body: { n: 5 }, raw: '{ "n": 5 }' });
});

test('system routes answer', async (t) => {
  const { app } = await testApp(t, { commit: 'abc' });
  assert.deepEqual((await app.inject('/healthz')).json(), { ok: true, commit: 'abc' });
  assert.equal((await app.inject('/readyz')).statusCode, 200);
  assert.ok((await app.inject('/docs/json')).json().components.securitySchemes.bearer);
});

test('/docs shows an example for every POST body', async (t) => {
  const { app } = await testApp(t, { evalEnabled: true });
  const { paths } = (await app.inject('/docs/json')).json();
  const bodies = Object.entries(paths).filter(([, path]) => path.post?.requestBody)
    .map(([url, path]) => [url, path.post.requestBody.content['application/json']]);
  assert.ok(bodies.length >= 9);
  assert.deepEqual(bodies.filter(([, body]) => !body.example && !body.examples && !body.schema.example && !body.schema.examples).map(([url]) => url), []);
});

test('an idle connection stays open longer than the proxy in front of us keeps it', async (t) => {
  const { app } = await testApp(t);
  assert.ok(app.server.keepAliveTimeout > 75_000);
});

test('readyz is 503 when Postgres and Redis are down', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { app } = await openApp(t, { databaseUrl: 'postgres://x@127.0.0.1:1/x', redisUrl: 'redis://127.0.0.1:1' });
  const { message } = isEnvelope(await app.inject('/readyz'), 503, 'NOT_READY');
  assert.match(message, /postgres, redis/);
});

test('tx rolls back when the function throws', async (t) => {
  const db = openDb(t);
  await migrate(db);
  let id;
  await assert.rejects(db.tx(async (client) => {
    [{ id }] = await client.query("INSERT INTO users (role, name) VALUES ('customer', 'ghost') RETURNING id");
    throw new Error('stop');
  }), /stop/);
  assert.deepEqual(await db.query('SELECT id FROM users WHERE id = $1', [id]), []);
});

test('tx retries a deadlock or serialization failure once, and nothing else', async (t) => {
  const db = openDb(t);
  const failWith = (code, times) => {
    let runs = 0;
    return { runs: () => runs, fn: async () => { if (runs++ < times) throw Object.assign(new Error(code), { code }); return runs; } };
  };
  assert.equal(await db.tx(failWith('40P01', 1).fn), 2);
  const always = failWith('40001', 9);
  await assert.rejects(db.tx(always.fn));
  assert.equal(always.runs(), 2);
  const other = failWith('23505', 9);
  await assert.rejects(db.tx(other.fn));
  assert.equal(other.runs(), 1);
});

test('a connection killed inside a transaction does not kill the process', async (t) => {
  t.mock.method(console, 'error', () => {});
  const db = openDb(t);
  await assert.rejects(db.tx(async (client) => {
    const [{ pid }] = await client.query('SELECT pg_backend_pid() AS pid');
    await db.query('SELECT pg_terminate_backend($1)', [pid]);
    await new Promise((resolve) => setTimeout(resolve, 100));
    await client.query('SELECT 1');
  }));
  assert.deepEqual(await db.query('SELECT 1 AS one'), [{ one: 1 }]);
});

test('two instances can migrate at the same time', async (t) => {
  await Promise.all([migrate(openDb(t)), migrate(openDb(t))]);
});
