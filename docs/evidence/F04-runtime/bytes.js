// Bytes that leave the app: answers to clients, and SQL to Postgres. Render bills both, because Supabase is outside Render.
// Two counting proxies sit around an app on this machine. TLS and TCP headers come on top and are not counted.
//   node --env-file=.env docs/evidence/F04-runtime/bytes.js --db 14 [--app <folder with src>] [--idle 60]
import { spawn } from 'node:child_process';
import { appendFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { migrate } from '../../../src/db/migrate.js';
import { createDb } from '../../../src/db/pool.js';
import { ownStores } from '../../../test/dispatchWorld.js';

const { values: o } = parseArgs({ options: { db: { type: 'string' }, app: { type: 'string', default: '.' }, idle: { type: 'string', default: '60' }, orders: { type: 'string', default: '150' }, seconds: { type: 'string', default: '60' }, label: { type: 'string', default: '' } } });
const LOCK = join(tmpdir(), 'tomato-freebox.lock'); // the one of freebox.js
const PORT = 3914;
const sent = { http: 0, sql: 0 };

// `up` counts what goes from the caller to the target, otherwise what comes back.
async function proxy(target, kind, up) {
  const server = createServer((a) => {
    const b = connect(target);
    (up ? a : b).on('data', (part) => { sent[kind] += part.length; });
    a.pipe(b).pipe(a);
    a.on('error', () => b.destroy());
    b.on('error', () => a.destroy());
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return server.address().port;
}

async function counted(work) {
  const before = { ...sent };
  await work();
  await sleep(300);
  return { http: sent.http - before.http, sql: sent.sql - before.sql };
}

const done = (child) => new Promise((resolve) => child.on('close', resolve));

for (;;) {
  try { writeFileSync(LOCK, String(process.pid), { flag: 'wx' }); break; } catch (err) { if (err.code !== 'EEXIST') throw err; await sleep(3000); }
}
let app;
try {
  const stores = await ownStores(Number(o.db));
  const db = createDb(stores);
  await migrate(db);
  await db.query('TRUNCATE users CASCADE');
  await db.close();
  const pg = new URL(stores.databaseUrl);
  const sqlPort = await proxy({ host: pg.hostname, port: Number(pg.port || 5432) }, 'sql', true);
  const httpPort = await proxy({ host: '127.0.0.1', port: PORT }, 'http', false);
  const base = `http://127.0.0.1:${httpPort}`;
  const env = { ...process.env, PORT, EVAL_ENABLED: 'true', LOG_LEVEL: 'error', DATABASE_URL: Object.assign(new URL(pg), { hostname: '127.0.0.1', port: sqlPort }).href, REDIS_URL: stores.redisUrl };
  app = spawn(process.execPath, ['src/server.js'], { cwd: resolve(o.app), env, stdio: 'inherit' });
  while (!(await fetch(`${base}/healthz`).then((r) => r.ok, () => false))) await sleep(200);

  const get = (encoding) => async () => {
    for (const path of ['/docs', '/docs/static/swagger-ui.css', '/docs/static/index.css', '/docs/static/swagger-ui-bundle.js', '/docs/static/swagger-ui-standalone-preset.js', '/docs/static/swagger-initializer.js', '/docs/static/favicon-32x32.png', '/docs/static/logo.svg', '/docs/json']) {
      const res = await fetch(base + path, { headers: { 'accept-encoding': encoding } });
      if (!res.ok) throw new Error(`${path} ${res.status}`);
      await res.arrayBuffer();
    }
  };
  const result = {
    'one health check': await counted(() => fetch(`${base}/healthz`).then((r) => r.text())),
    'docs, no compression': await counted(get('identity')),
    'docs, br offered': await counted(get('br, gzip')),
    [`idle ${o.idle} s, before any order`]: await counted(() => sleep(o.idle * 1000)),
    [`judges, ${o.orders} orders in ${o.seconds} s`]: await counted(() => done(spawn(process.execPath, ['kit/judge-sim.mjs', '--base', base, '--orders', o.orders, '--seconds', o.seconds], { stdio: ['ignore', 'ignore', 'inherit'] }))),
  };
  console.table(result);
  appendFileSync(join(import.meta.dirname, 'bytes.jsonl'), JSON.stringify({ at: new Date().toISOString(), label: o.label, result }) + '\n');
} finally {
  app?.kill();
  rmSync(LOCK, { force: true });
}
process.exit();
