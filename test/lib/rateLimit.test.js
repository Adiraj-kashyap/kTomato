import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LIMITS } from '../../src/lib/rateLimit.js';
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

test('with Redis down everyone passes at once', async (t) => {
  const { app, redis } = await testApp(t);
  const { riders: [rider] } = await createActors(app, { riders: 1 });
  redis.commands.disconnect();
  const started = performance.now();
  const answers = await Promise.all(Array.from({ length: LIMITS.other + 5 }, () =>
    app.inject({ url: `/api/riders/${rider.id}/offers`, headers: bearer(rider.token) })));
  assert.ok(answers.every((res) => res.statusCode === 200));
  assert.ok(performance.now() - started < 2000);
});
