import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { authenticate, requireRole, requireSelf } from '../../../src/modules/auth/guards.js';
import { seed } from '../../../src/db/seed.js';
import { ownStores } from '../../dispatchWorld.js';
import { bearer, createActors, testApp } from '../../helpers.js';

const post = (app, url, payload) => app.inject({ method: 'POST', url, payload });
const code = (res) => res.json().error?.code;
const newUser = (over) => ({ email: `${randomUUID()}@Test.live`, password: 'long enough', name: 'Asha', role: 'customer', ...over });

test('register, then login with any letter case', async (t) => {
  const { app, db } = await testApp(t);
  const body = newUser({ role: 'rider', lat: 12.9, lng: 80.2 });
  const created = await post(app, '/api/auth/register', body);
  assert.equal(created.statusCode, 201, created.body);
  const { token, user } = created.json();
  assert.deepEqual(user, { id: user.id, email: body.email.toLowerCase(), name: 'Asha', role: 'rider' });
  const claims = app.jwt.verify(token);
  assert.deepEqual([claims.sub, claims.role, claims.exp - claims.iat], [user.id, 'rider', 7 * 24 * 3600]);
  assert.deepEqual(await db.query('SELECT capacity, load FROM riders WHERE id = $1', [user.id]), [{ capacity: 2, load: 0 }]);

  const login = await post(app, '/api/auth/login', { email: body.email.toUpperCase(), password: body.password });
  assert.equal(login.statusCode, 200);
  assert.deepEqual(login.json().user, user);
});

test('the same email twice at once: one account, one 409', async (t) => {
  const { app } = await testApp(t);
  const body = newUser();
  const results = await Promise.all([post(app, '/api/auth/register', body), post(app, '/api/auth/register', body)]);
  assert.deepEqual(results.map((r) => r.statusCode).sort(), [201, 409]);
  assert.equal(code(results.find((r) => r.statusCode === 409)), 'EMAIL_TAKEN');
});

test('register refuses bad input', async (t) => {
  const { app } = await testApp(t);
  for (const over of [{ role: 'admin' }, { password: 'short' }, { email: 'nope' }, { name: '' }, { name: 'a\u0000b' }, { lat: 12 }, { lat: 91, lng: 0 }]) {
    const res = await post(app, '/api/auth/register', newUser(over));
    assert.equal(res.statusCode, 400, JSON.stringify(over));
    assert.equal(code(res), 'VALIDATION_ERROR');
  }
});

test('a wrong password and an unknown email look the same', async (t) => {
  const { app, db } = await testApp(t);
  await seed(db);
  const wrong = await post(app, '/api/auth/login', { email: 'admin@tomato.live', password: 'wrong' });
  const unknown = await post(app, '/api/auth/login', { email: `${randomUUID()}@x.live`, password: 'wrong' });
  for (const res of [wrong, unknown]) assert.deepEqual([res.statusCode, code(res)], [401, 'BAD_CREDENTIALS']);
  assert.equal(wrong.json().error.message, unknown.json().error.message);
});

test('seeding again, or during another seed, adds nothing', async (t) => {
  const { db } = await testApp(t, await ownStores(4)); // it empties the demo menu, which other test files read
  const mine = "restaurant_id = (SELECT id FROM users WHERE email = 'restaurant@tomato.live')";
  const menuSize = async () => (await db.query(`SELECT count(*)::int AS n FROM menu_items WHERE ${mine}`))[0].n;
  await seed(db);
  await seed(db);
  assert.deepEqual(await db.query("SELECT count(*)::int AS n FROM users WHERE email LIKE '%@tomato.live'"), [{ n: 4 }]);
  assert.equal(await menuSize(), 6);

  // Stand in for another seed that has added its menu but not committed yet.
  await db.query(`DELETE FROM menu_items WHERE ${mine}`);
  let second;
  await db.tx(async (client) => {
    const [{ id }] = await client.query("SELECT id FROM users WHERE email = 'restaurant@tomato.live' FOR UPDATE");
    await client.query("INSERT INTO menu_items (restaurant_id, name, price_paise) VALUES ($1, 'first', 100)", [id]);
    second = seed(db);
    await Promise.race([second, new Promise((resolve) => setTimeout(resolve, 500))]);
  });
  await second;
  const during = await menuSize();
  await db.query(`DELETE FROM menu_items WHERE ${mine}`);
  await seed(db);
  assert.deepEqual([during, await menuSize()], [1, 6]);
});

test('bad tokens are 401, even when the body is bad too', async (t) => {
  const { app, config } = await testApp(t);
  app.post('/guarded', { onRequest: authenticate, schema: { body: { type: 'object', required: ['x'] } } }, async () => ({}));
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const sign = (header, claims, hash = 'sha256') => {
    const data = `${encode(header)}.${encode(claims)}`;
    return `${data}.${createHmac(hash, config.jwtSecret).update(data).digest('base64url')}`;
  };
  const claims = { sub: randomUUID(), role: 'admin', iat: 1, exp: 4e9 };
  const good = sign({ alg: 'HS256', typ: 'JWT' }, claims);
  const send = (headers) => app.inject({ method: 'POST', url: '/guarded', headers, payload: {} });
  assert.equal((await send(bearer(good))).statusCode, 400);
  const bad = {
    garbage: 'a.b.c',
    'changed signature': good.replace(/[^.]+$/, 'AAAA'),
    'alg none': `${encode({ alg: 'none', typ: 'JWT' })}.${encode(claims)}.`,
    HS512: sign({ alg: 'HS512', typ: 'JWT' }, claims, 'sha512'),
    expired: sign({ alg: 'HS256', typ: 'JWT' }, { ...claims, exp: 2 }),
  };
  for (const [name, headers] of [['no token', {}], ...Object.entries(bad).map(([name, token]) => [name, bearer(token)])]) {
    const res = await send(headers);
    assert.deepEqual([res.statusCode, code(res)], [401, 'UNAUTHENTICATED'], name);
  }
});

test('a remembered token is still refused once it is changed or expired', async (t) => {
  const { app } = await testApp(t);
  app.get('/me', { onRequest: authenticate }, async (req) => req.user);
  const claims = { sub: randomUUID(), role: 'rider' };
  const token = app.jwt.sign(claims, { expiresIn: '1h' });
  const get = (value) => app.inject({ url: '/me', headers: bearer(value) });
  for (let i = 0; i < 2; i++) assert.equal((await get(token)).json().sub, claims.sub);
  assert.equal(app.verified.size, 1);

  const [head, , signature] = token.split('.');
  const admin = Buffer.from(JSON.stringify({ ...claims, role: 'admin', exp: 4e9 })).toString('base64url');
  assert.equal((await get(`${head}.${admin}.${signature}`)).statusCode, 401);
  const later = Date.now() + 3600_000;
  t.mock.method(Date, 'now', () => later);
  assert.equal((await get(token)).statusCode, 401);
});

test('at most 1000 tokens are remembered', async (t) => {
  const { app } = await testApp(t);
  app.get('/me', { onRequest: authenticate }, async (req) => req.user);
  for (let i = 0; i < 1005; i++) await app.inject({ url: '/me', headers: bearer(app.jwt.sign({ sub: String(i), role: 'rider' })) });
  assert.equal(app.verified.size, 1000);
});

test('role matrix', async (t) => {
  const { app, db } = await testApp(t);
  await seed(db);
  for (const role of ['customer', 'restaurant', 'rider']) app.get(`/only/${role}`, { onRequest: [authenticate, requireRole(role)] }, async () => ({}));
  app.get('/only/admin', { onRequest: [authenticate, requireRole()] }, async () => ({}));
  app.get('/self/:id', { onRequest: [authenticate, requireSelf('id')] }, async () => ({}));

  const actors = await createActors(app, { riders: 2, restaurants: 1, customers: 1 });
  const admin = await post(app, '/api/auth/login', { email: 'admin@tomato.live', password: 'Tomato@123' });
  const tokens = { customer: actors.customers[0].token, restaurant: actors.restaurants[0].token, rider: actors.riders[0].token, admin: admin.json().token };
  const [me, other] = actors.riders;
  //                              customer restaurant rider admin
  const matrix = {
    '/only/customer':               [200, 403, 403, 200],
    '/only/restaurant':             [403, 200, 403, 200],
    '/only/rider':                  [403, 403, 200, 200],
    '/only/admin':                  [403, 403, 403, 200],
    [`/self/${me.id}`]:             [403, 403, 200, 200],
    [`/self/${other.id}`]:          [403, 403, 403, 200],
    [`/api/riders/${me.id}/offers`]:    [403, 403, 200, 200],
    [`/api/riders/${other.id}/offers`]: [403, 403, 403, 200],
  };
  for (const [url, expected] of Object.entries(matrix)) {
    const got = await Promise.all(Object.values(tokens).map((token) => app.inject({ url, headers: bearer(token) })));
    assert.deepEqual(got.map((res) => res.statusCode), expected, url);
  }
});
