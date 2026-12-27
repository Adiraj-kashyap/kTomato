import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { compare, report } from '../../../scripts/compare.js';
import { buildApp } from '../../../src/app.js';
import { migrate } from '../../../src/db/migrate.js';
import { createDb } from '../../../src/db/pool.js';
import { createDispatchQueue } from '../../../src/modules/dispatch/queue.js';
import { createRedis, keys } from '../../../src/redis.js';
import { ownStores } from '../../../test/dispatchWorld.js';
import { bearer, createActors, testConfig } from '../../../test/helpers.js';

const POLL_MS = 2000;
const config = { ...testConfig(), ...await ownStores(9) }; // its own database and Redis number, localhost only
const db = createDb(config);
const redis = createRedis(config);
const queue = createDispatchQueue(redis);
const app = await buildApp({ config, db, redis, queue });
await migrate(db);
await db.query('TRUNCATE users CASCADE');
await redis.commands.flushdb();
const base = await app.listen({ host: '127.0.0.1', port: 0 });
const { riders: [rider], customers: [customer], restaurants: [restaurant] } = await createActors(app, { riders: 1, customers: 1, restaurants: 1 });
const [{ id }] = await db.query(`
  INSERT INTO orders (customer_id, restaurant_id, rider_id, status, payment_status, items, total_paise, pickup_lat, pickup_lng, drop_lat, drop_lng, idempotency_key, request_hash, accepted_at, ready_at, picked_up_at)
  VALUES ($1, $2, $3, 'PICKED_UP', 'PAID', '[]', 100, 12.97, 80.22, 12.99, 80.24, $4, 'x', now(), now(), now()) RETURNING id`, [customer.id, restaurant.id, rider.id, randomUUID()]);
await db.query("INSERT INTO order_events (order_id, type, data, actor_role) VALUES ($1, 'STATUS', '{\"status\":\"PLACED\"}', 'customer')", [id]);
await redis.commands.sadd(keys.riderOrders(rider.id), id);

let seen = 0;
let wake = () => {};
const stream = new AbortController();
const res = await fetch(`${base}/api/orders/${id}/track`, { headers: bearer(customer.token), signal: stream.signal });
(async () => {
  let text = '';
  for await (const chunk of res.body) {
    text += Buffer.from(chunk).toString();
    const frames = text.split('\n\n');
    text = frames.pop();
    for (const frame of frames.filter((f) => f.startsWith('id:'))) seen = JSON.parse(frame.split('\ndata: ')[1]).rider.lat;
    wake();
  }
})().catch(() => {});

let step = 0;
const ping = async () => {
  const lat = 12.97 + (++step % 1000) / 1e5;
  const sent = await fetch(`${base}/api/riders/${rider.id}/location`, { method: 'POST', headers: { ...bearer(rider.token), 'content-type': 'application/json' }, body: JSON.stringify({ lat, lng: 80.22 }) });
  await sent.arrayBuffer();
  return lat;
};

try {
  const run = await compare({
    dir: import.meta.dirname, where: 'laptop, Docker', inUse: 'sse', calls: 10, rounds: 5,
    variants: {
      sse: async () => {
        const lat = await ping();
        while (seen !== lat) await new Promise((resolve) => { wake = resolve; });
      },
      // The ping falls at a random moment between two polls.
      polling_2s: async () => {
        const lat = await ping();
        for (let wait = Math.random() * POLL_MS; ; wait = POLL_MS) {
          await sleep(wait);
          const order = await (await fetch(`${base}/api/orders/${id}`, { headers: bearer(customer.token) })).json();
          if (order.rider.lat === lat) return;
        }
      },
    },
  });
  console.log(run.ms, 'winner:', run.winner ?? 'none', run.p95ByRound);
  report();
} finally {
  stream.abort();
  await db.query('TRUNCATE users CASCADE');
  await app.close();
  await queue.close();
  redis.close();
  await db.close();
}
