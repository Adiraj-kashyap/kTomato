import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { migrate } from '../src/db/migrate.js';
import { createDb } from '../src/db/pool.js';
import { createDispatchQueue } from '../src/modules/dispatch/queue.js';
import { createRedis } from '../src/redis.js';

export function testConfig() {
  const config = { ...loadConfig(), logLevel: 'silent', openrouterKey: null };
  for (const url of [config.databaseUrl, config.redisUrl]) {
    if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Tests write data, so DATABASE_URL and REDIS_URL must point at localhost. Fix .env, see .env.example');
  }
  return config;
}

export function openDb(t) {
  const db = createDb(testConfig());
  t.after(() => db.close());
  return db;
}

// Does not touch the database, so overrides may point at servers that are down.
export async function openApp(t, overrides = {}) {
  const config = { ...testConfig(), ...overrides };
  const db = createDb(config);
  const redis = createRedis(config);
  const queue = createDispatchQueue(redis); // no worker, so jobs only wait there
  const app = await buildApp({ config, db, redis, queue });
  // t.after runs hooks in the order they were added, so a test's own hook would find the pool closed.
  const cleanups = [];
  t.after(async () => {
    try {
      for (const cleanup of cleanups) await cleanup();
    } finally {
      await app.close(); await queue.close(); redis.close(); await db.close();
    }
  });
  return { app, db, redis, queue, config, beforeClose: (cleanup) => cleanups.push(cleanup) };
}

// Usage: const { app, db, redis } = await testApp(t). Everything closes when the test ends.
export async function testApp(t, overrides) {
  const parts = await openApp(t, overrides);
  await migrate(parts.db);
  return parts;
}

export async function createActors(app, body = {}) {
  const res = await app.inject({ method: 'POST', url: '/api/eval/actors', payload: { near: { lat: 12.97, lng: 80.22 }, ...body } });
  if (res.statusCode !== 200) throw new Error(res.body);
  return res.json();
}

export const bearer = (token) => ({ authorization: `Bearer ${token}` });
