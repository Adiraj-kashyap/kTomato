// CPU time in a container from the start of the process until /healthz answers. At 0.1 CPU the wait is about ten times this.
//   node --env-file=.env docs/evidence/F04-runtime/startup.js --db 14 [--app <folder with src and docs>] [--other <second version of it>] [--cpus 2]
// Compare only numbers of one run: the same command took twice as long at another time of the day.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { migrate } from '../../../src/db/migrate.js';
import { createDb } from '../../../src/db/pool.js';
import { ownStores } from '../../../test/dispatchWorld.js';

const { values: o } = parseArgs({ options: { db: { type: 'string' }, app: { type: 'string', default: '.' }, other: { type: 'string' }, cpus: { type: 'string', default: '2' }, label: { type: 'string', default: '' }, rounds: { type: 'string', default: '3' } } });
const app = resolve(o.app);
const name = `freebox-${o.db}-start`;
const cache = `freebox-${o.db}-cache`; // stands for a cache folder that the build made
const LOCK = join(tmpdir(), 'tomato-freebox.lock'); // the one of freebox.js
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const packages = `freebox-${o.db}-packages`; // a copy, because mounting package.json leaves an empty file in the volume
const node = 'node src/server.js';
const VARIANTS = {
  server: node,
  'server, compile cache': `NODE_COMPILE_CACHE=/cache ${node}`,
  'npm run x3, as on Render': 'npm run migrate && npm run seed && npm start',
  'node x3': `node src/db/migrate.js && node src/db/seed.js && ${node}`,
  'node x3, compile cache': `export NODE_COMPILE_CACHE=/cache; node src/db/migrate.js && node src/db/seed.js && ${node}`,
};
if (o.other) VARIANTS['server, other version'] = node;

async function start(command, stores, folder = app) {
  const inside = (url, host) => Object.assign(new URL(url), { hostname: host }).href;
  const env = { PORT: 3000, EVAL_ENABLED: 'true', JWT_SECRET: 'freebox-secret-that-is-long-enough-0123', PAYMENT_WEBHOOK_SECRET: 'x', DATABASE_URL: inside(stores.databaseUrl, 'postgres'), REDIS_URL: inside(stores.redisUrl, 'redis') };
  const started = Date.now();
  docker('run', '-d', '--init', '--name', name, '--cpus', o.cpus, '--memory', '512m', '--network', 'tomato-live_default', '-p', '127.0.0.1::3000',
    '-v', `${packages}:/w`, '-v', `${cache}:/cache`, ...['src', 'docs', 'package.json'].flatMap((p) => ['-v', `${join(folder, p)}:/w/app/${p}:ro`]), '-w', '/w/app',
    ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]), 'node:22-alpine', 'sh', '-c', command);
  try {
    const base = `http://${docker('port', name, '3000').split('\n')[0]}`;
    while (!(await fetch(`${base}/healthz`).then((r) => r.ok, () => false))) {
      if (Date.now() - started > 120_000) throw new Error(docker('logs', name));
      await sleep(50);
    }
    const cpu = Number(docker('exec', name, 'cat', '/sys/fs/cgroup/cpu.stat').match(/usage_usec (\d+)/)[1]) / 1000;
    const memory = Number(docker('exec', name, 'cat', '/sys/fs/cgroup/memory.stat').match(/^anon (\d+)/m)[1]) / 1e6;
    const wait = Date.now() - started;
    docker('stop', '-t', '15', name); // a clean end writes the compile cache
    return { cpu_ms: Math.round(cpu), wait_ms: wait, memory_mb: Math.round(memory) };
  } finally {
    docker('rm', '-f', name);
  }
}

for (;;) {
  try { writeFileSync(LOCK, String(process.pid), { flag: 'wx' }); break; } catch (err) { if (err.code !== 'EEXIST') throw err; await sleep(3000); }
}
try {
  const stores = await ownStores(Number(o.db));
  const db = createDb(stores);
  await migrate(db);
  await db.close();
  const volume = `freebox-${createHash('sha256').update(readFileSync(join(app, 'package-lock.json'))).digest('hex').slice(0, 12)}`;
  docker('run', '--rm', '-v', `${volume}:/from:ro`, '-v', `${packages}:/w`, 'node:22-alpine', 'sh', '-c', 'cp -a /from/node_modules /w/');
  docker('volume', 'create', cache);
  await start(VARIANTS['node x3, compile cache'], stores); // fills the cache, not counted
  const runs = Object.fromEntries(Object.keys(VARIANTS).map((key) => [key, []]));
  for (let i = 0; i < Number(o.rounds); i++) for (const [key, command] of Object.entries(VARIANTS)) runs[key].push(await start(command, stores, key === 'server, other version' ? resolve(o.other) : app));
  console.table(Object.fromEntries(Object.entries(runs).map(([key, all]) => [key, all.toSorted((a, b) => a.cpu_ms - b.cpu_ms)[all.length >> 1]])));
  appendFileSync(join(import.meta.dirname, 'startup.jsonl'), JSON.stringify({ at: new Date().toISOString(), label: o.label, cpus: o.cpus, runs }) + '\n');
} finally {
  try { docker('volume', 'rm', '-f', cache, packages); } catch { /* never made */ }
  rmSync(LOCK, { force: true });
}
