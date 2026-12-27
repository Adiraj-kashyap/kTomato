// CPU the server spends on one order from create to DELIVERED, without the judges' polling. Finds ideas; freebox.js decides.
//   node --env-file=D:/tomato-live/.env docs/evidence/F02-write/order.js --label idea --apps .snap/base,. [--orders 200] [--rounds 3] [--profile]
// Each round starts every app folder in turn, so a busy laptop slows all of them alike. Compare within one line only.
import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { appendFileSync, rmSync, writeFileSync } from 'node:fs';
import { Session } from 'node:inspector/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const DB = 12;
const AT_ONCE = 10;
const LOCK = join(tmpdir(), 'tomato-freebox.lock'); // the same lock as freebox.js

async function serve() {
  const session = new Session();
  session.connect();
  process.on('message', async ({ ask, file }) => {
    if (ask === 'start') { await session.post('Profiler.enable'); await session.post('Profiler.start'); }
    if (ask === 'stop') writeFileSync(file, JSON.stringify((await session.post('Profiler.stop')).profile));
    process.send(process.cpuUsage());
  });
  await import(pathToFileURL(resolve(process.argv[3], 'src/server.js')));
  process.send('up');
}

async function takeLock() {
  for (;;) {
    try { return writeFileSync(LOCK, String(process.pid), { flag: 'wx' }); } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      await sleep(1000); // freebox.js removes the lock of a dead process
    }
  }
}

async function drive(base, db, options) {
  const { sign } = await import('../../../src/modules/payments/provider.js');
  const call = async (method, path, token, body, headers = {}) => {
    const res = await fetch(base + path, { method, body: typeof body === 'string' ? body : body && JSON.stringify(body), headers: { ...(body && { 'content-type': 'application/json' }), ...(token && { authorization: `Bearer ${token}` }), ...headers } });
    const json = await res.json();
    if (!res.ok) throw new Error(`${path} ${res.status} ${JSON.stringify(json)}`);
    return json;
  };
  const near = { lat: 12.97, lng: 80.22 };
  const actors = await call('POST', '/api/eval/actors', null, { riders: 100, restaurants: 10, customers: 50, near, rider_capacity: 2 });
  const riders = new Map(actors.riders.map((r) => [r.id, r]));
  const one = async (i) => {
    const shop = actors.restaurants[i % 10];
    const o = await call('POST', '/api/orders', actors.customers[i % 50].token, { restaurant_id: shop.id, items: [{ name: 'Dosa', qty: 1, price: 90 }] }, { 'idempotency-key': randomUUID() });
    const raw = JSON.stringify({ id: randomUUID(), type: 'payment.succeeded', data: { order_id: o.id, amount: o.total } });
    await call('POST', '/api/payments/webhook', null, raw, { 'x-signature': sign(raw, process.env.PAYMENT_WEBHOOK_SECRET, Math.floor(Date.now() / 1000)) });
    const move = (who, status) => call('POST', `/api/orders/${o.id}/status`, who.token, { status });
    await move(shop, 'ACCEPTED');
    await move(shop, 'READY');
    let offer;
    for (let n = 0; !offer; n++) {
      if (n === 500) throw new Error(`no offer for ${o.id}`);
      await sleep(10);
      [offer] = await db.query("SELECT id, rider_id FROM offers WHERE order_id = $1 AND status = 'PENDING'", [o.id]);
    }
    const rider = riders.get(offer.rider_id);
    await call('POST', `/api/riders/${rider.id}/offers/${offer.id}/accept`, rider.token);
    await move(rider, 'PICKED_UP');
    await move(rider, 'DELIVERED');
  };
  return async () => {
    let next = 0;
    await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (next < options.orders) await one(next++); }));
  };
}

async function measure(app, stores, db, options) {
  await db.query('TRUNCATE users CASCADE');
  const { createRedis } = await import('../../../src/redis.js');
  const redis = createRedis(stores);
  await redis.commands.flushdb();
  redis.close();
  const port = 3912;
  const child = fork(import.meta.filename, ['serve', app], { silent: true, env: { ...process.env, PORT: port, DATABASE_URL: stores.databaseUrl, REDIS_URL: stores.redisUrl, EVAL_ENABLED: 'true', LOG_LEVEL: 'info' } });
  const ended = once(child, 'exit');
  child.stdout.resume();
  child.stderr.pipe(process.stderr, { end: false });
  const answer = async () => (await Promise.race([once(child, 'message'), ended.then(() => { throw new Error('the server ended'); })]))[0];
  const ask = (message) => { const reply = answer(); child.send(message); return reply; };
  try {
    await answer();
    const round = await drive(`http://127.0.0.1:${port}`, db, options);
    const cost = async () => {
      const before = await ask({ ask: 'cpu' });
      await round();
      const after = await ask({ ask: 'cpu' });
      return Number(((after.user + after.system - before.user - before.system) / 1000 / options.orders).toFixed(2));
    };
    const cold = await cost();
    if (options.profile) await ask({ ask: 'start' });
    const warm = await cost();
    if (options.profile) await ask({ ask: 'stop', file: join(tmpdir(), 'f02.cpuprofile') });
    return { cold, warm };
  } finally {
    child.kill();
    await ended;
  }
}

async function main() {
  const text = (value) => ({ type: 'string', default: value });
  const { values } = parseArgs({ options: { label: text('run'), apps: text('.'), orders: text('200'), rounds: text('3'), profile: { type: 'boolean' } } });
  const options = { ...values, orders: Number(values.orders) };
  const { ownStores } = await import('../../../test/dispatchWorld.js');
  const { createDb } = await import('../../../src/db/pool.js');
  const { migrate } = await import('../../../src/db/migrate.js');
  const stores = await ownStores(DB);
  const db = createDb(stores);
  await takeLock();
  try {
    await migrate(db);
    const cost = {};
    for (let i = 0; i < Number(options.rounds); i++) {
      for (const app of options.apps.split(',')) {
        const { cold, warm } = await measure(app, stores, db, options);
        cost[app] ??= { cold: [], warm: [] };
        cost[app].cold.push(cold);
        cost[app].warm.push(warm);
      }
    }
    const result = { at: new Date().toISOString(), label: options.label, orders: options.orders, cpu_ms_per_order: cost };
    console.log(JSON.stringify(result));
    if (!options.profile) appendFileSync(join(import.meta.dirname, 'orders.jsonl'), JSON.stringify(result) + '\n');
  } finally {
    rmSync(LOCK, { force: true });
    await db.close();
  }
}

await (process.argv[2] === 'serve' ? serve() : main());
