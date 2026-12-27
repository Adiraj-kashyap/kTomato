import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { LIMITS } from '../../src/lib/rateLimit.js';
import { signToken } from '../../src/modules/auth/guards.js';
import { bearer, createActors, openApp, testApp } from '../helpers.js';

const ping = (app, rider) => app.inject({
  method: 'POST', url: `/api/riders/${rider.id}/location`, headers: bearer(rider.token), payload: { lat: 12.97, lng: 80.22 },
});
const pings = (app, rider, n) => Promise.all(Array.from({ length: n }, () => ping(app, rider)));

test('one user over the limit gets 429 and Retry-After, others and other routes do not', async (t) => {
  const { app } = await testApp(t);
  const { riders: [busy, calm] } = await createActors(app, { riders: 2 });
  const answers = await pings(app, busy, LIMITS.location + 3);
  const refused = answers.filter((res) => res.statusCode === 429);
  assert.equal(refused.length, 3);
  assert.equal(refused[0].json().error.code, 'RATE_LIMITED');
  const wait = Number(refused[0].headers['retry-after']);
  assert.ok(wait > 0 && wait <= 60, `Retry-After ${wait}`);
  assert.equal((await ping(app, calm)).statusCode, 200);
  assert.equal((await app.inject({ url: `/api/riders/${busy.id}/offers`, headers: bearer(busy.token) })).statusCode, 200);
});

test('requests without a user are not limited', async (t) => {
  const { app } = await openApp(t);
  const answers = await Promise.all(Array.from({ length: LIMITS.other + 5 }, () => app.inject('/healthz')));
  assert.ok(answers.every((res) => res.statusCode === 200 && !res.headers['x-ratelimit-limit']));
});

test('with Redis down everyone passes, and nobody waits for it', async (t) => {
  const { app } = await testApp(t, { redisUrl: 'redis://127.0.0.1:1' });
  const id = randomUUID();
  const headers = bearer(signToken(app, { id, role: 'rider' }));
  const poll = () => app.inject({ url: `/api/riders/${id}/offers`, headers });
  await poll(); // fills the caches
  await setTimeout(1000); // by now the pause between two connection attempts is long
  const started = performance.now();
  const answers = [];
  for (let i = 0; i < 5; i++) answers.push(await poll());
  const ms = performance.now() - started;
  assert.ok(answers.every((res) => res.statusCode === 200));
  assert.ok(ms < 150, `${ms} ms`);
});
