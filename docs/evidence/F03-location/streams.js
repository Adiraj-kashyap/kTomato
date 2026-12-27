// CPU per ping, without viewers and with 50 open streams. The judges' load has no streams, so freebox.js cannot show this.
//   node --env-file=D:/tomato-live/.env docs/evidence/F03-location/streams.js "<label>"
// 100 riders carry one order each. The number of location messages the viewers got is written down too,
// so that a saving cannot hide a stream that went quiet. Same container and lock as scripts/freebox.js.
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createDb } from '../../../src/db/pool.js';
import { migrate } from '../../../src/db/migrate.js';
import { createRedis, keys } from '../../../src/redis.js';
import { ownStores } from '../../../test/dispatchWorld.js';
import { bearer } from '../../../test/helpers.js';

const DB = 13, NAME = `freebox-${DB}`, RIDERS = 100, VIEWERS = 50, PER_SECOND = 200, SECONDS = 10;
const LOCK = join(tmpdir(), 'tomato-freebox.lock');
const app = fileURLToPath(new URL('../../..', import.meta.url));
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const cpuUs = () => Number(docker('exec', NAME, 'cat', '/sys/fs/cgroup/cpu.stat').match(/usage_usec (\d+)/)[1]);

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function takeLock() {
  for (;;) {
    try { return writeFileSync(LOCK, String(process.pid), { flag: 'wx' }); } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      const owner = Number(readFileSync(LOCK, 'utf8'));
      if (owner && !alive(owner)) rmSync(LOCK, { force: true }); else await sleep(5000);
    }
  }
}

async function start({ databaseUrl, redisUrl }) {
  const inside = (url, hostname) => Object.assign(new URL(url), { hostname }).href;
  const volume = `freebox-${createHash('sha256').update(readFileSync(join(app, 'package-lock.json'))).digest('hex').slice(0, 12)}`;
  const env = { PORT: 3000, EVAL_ENABLED: 'true', JWT_SECRET: 'freebox-secret-that-is-long-enough-0123', PAYMENT_WEBHOOK_SECRET: 'x', DATABASE_URL: inside(databaseUrl, 'postgres'), REDIS_URL: inside(redisUrl, 'redis') };
  docker('run', '-d', '--rm', '--name', NAME, '--cpus', '1', '--memory', '512m', '--network', 'tomato-live_default', '-p', '127.0.0.1::3000',
    '-v', `${volume}:/w`, '-v', `${join(app, 'src')}:/w/app/src:ro`, '-v', `${join(app, 'docs')}:/w/app/docs:ro`, '-w', '/w/app',
    ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]), 'node:22-alpine', 'node', 'src/server.js');
  const base = `http://${docker('port', NAME, '3000').split('\n')[0]}`;
  for (let i = 0; !(await fetch(`${base}/healthz`).then((r) => r.ok, () => false)); i++) {
    if (i === 100) throw new Error('The app did not start');
    await sleep(300);
  }
  return base;
}

async function pings(base, riders, seconds = SECONDS) {
  const before = cpuUs(), sent = [];
  let failed = 0;
  for (let i = 0; i < PER_SECOND * seconds; i++) {
    const { id, token } = riders[i % riders.length];
    sent.push(fetch(`${base}/api/riders/${id}/location`, { method: 'POST', headers: { ...bearer(token), 'content-type': 'application/json' }, body: JSON.stringify({ lat: 12.97 + Math.random() / 100, lng: 80.22 }) })
      .then(async (res) => { await res.arrayBuffer(); if (!res.ok) failed++; }));
    if (i % 5 === 4) await sleep(5000 / PER_SECOND);
  }
  await Promise.all(sent);
  await sleep(200);
  if (failed) throw new Error(`${failed} pings failed`);
  return Number(((cpuUs() - before) / 1000 / sent.length).toFixed(3));
}

await takeLock();
const stores = await ownStores(DB);
const db = createDb(stores), redis = createRedis(stores);
const stop = new AbortController();
try {
  await migrate(db);
  await db.query('TRUNCATE users CASCADE');
  await redis.commands.flushdb();
  const base = await start(stores);
  const { riders, customers: [customer], restaurants: [restaurant] } = await (await fetch(`${base}/api/eval/actors`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ riders: RIDERS, customers: 1, restaurants: 1, near: { lat: 12.97, lng: 80.22 } }) })).json();
  const orders = [];
  for (const rider of riders) {
    const [{ id }] = await db.query(`
      INSERT INTO orders (customer_id, restaurant_id, rider_id, status, payment_status, items, total_paise, pickup_lat, pickup_lng, drop_lat, drop_lng, idempotency_key, request_hash, accepted_at, ready_at, picked_up_at)
      VALUES ($1, $2, $3, 'PICKED_UP', 'PAID', '[]', 100, 12.97, 80.22, 12.99, 80.24, $4, 'x', now(), now(), now()) RETURNING id`, [customer.id, restaurant.id, rider.id, randomUUID()]);
    await redis.commands.sadd(keys.riderOrders(rider.id), id);
    orders.push(id);
  }
  await pings(base, riders, 5); // warm-up
  const unwatched = await pings(base, riders);
  let messages = 0;
  for (const id of orders.slice(0, VIEWERS)) {
    const res = await fetch(`${base}/api/orders/${id}/track`, { headers: bearer(customer.token), signal: stop.signal });
    if (!res.ok) throw new Error(`track ${res.status}`);
    (async () => { for await (const chunk of res.body) messages += Buffer.from(chunk).toString().split('"type":"location"').length - 1; })().catch(() => {});
  }
  const watched = await pings(base, riders);
  const result = { at: new Date().toISOString(), label: process.argv[2] ?? 'run', ping_ms_no_viewers: unwatched, ping_ms_50_viewers: watched, messages, messages_expected: PER_SECOND * SECONDS * VIEWERS / RIDERS };
  console.log(result);
  appendFileSync(join(import.meta.dirname, 'streams.jsonl'), JSON.stringify(result) + '\n');
} finally {
  stop.abort();
  try { docker('rm', '-f', NAME); } catch { /* it never started */ }
  rmSync(LOCK, { force: true });
  redis.close();
  await db.close();
}
