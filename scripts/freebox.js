// Runs this folder's app in a container as small as Render Free, sends it the judges' load, and counts the CPU it needs.
//   node --env-file=.env scripts/freebox.js --db 10 --label baseline --out docs/evidence/F01-name
// --cpus 0.1  --orders 150  --seconds 60  --node "--max-semi-space-size=16"  --env "NAME=value,OTHER=value"
// Compare cpu_ms_per_request first: it is steadier than times in ms. Needs Docker, and Postgres and Redis from compose.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { createDb } from '../src/db/pool.js';
import { migrate } from '../src/db/migrate.js';
import { ownStores } from '../test/dispatchWorld.js';

const LOCK = join(tmpdir(), 'tomato-freebox.lock');
const LOAD_LIMIT_MS = 180_000;
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
// Two runs at once would compete for the laptop and spoil both results.
async function takeLock() {
  for (;;) {
    try {
      return writeFileSync(LOCK, String(process.pid), { flag: 'wx' });
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      const owner = Number(readFileSync(LOCK, 'utf8'));
      if (owner && !alive(owner)) rmSync(LOCK, { force: true });
      else { console.log('Another tab is measuring, waiting'); await sleep(5000); }
    }
  }
}

export function parseSim(text) {
  const p95 = {};
  let requests = 0;
  for (const [, kind, calls, , p] of text.matchAll(/│ (\w+)\s+│ (\d+)\s+│ (\d+)\s+│ (\d+)\s+│/g)) {
    p95[kind] = Number(p);
    requests += Number(calls);
  }
  const [, delivered, orders] = text.match(/delivered (\d+)\/(\d+)/) ?? [];
  return { pass: text.includes('\nPASS'), delivered: `${delivered}/${orders}`, requests, p95 };
}

const cpuStat = (name) => Object.fromEntries(docker('exec', name, 'cat', '/sys/fs/cgroup/cpu.stat').split('\n').map((line) => line.split(' ')).map(([k, v]) => [k, Number(v)]));

// Installed once per lock file, inside Linux. Reading node_modules from a Windows folder takes minutes.
function modulesVolume(app) {
  const volume = `freebox-${createHash('sha256').update(readFileSync(join(app, 'package-lock.json'))).digest('hex').slice(0, 12)}`;
  if (docker('volume', 'ls', '-q', '--filter', `name=${volume}`)) return volume;
  console.log('Installing the packages for this lock file, once');
  try {
    docker('run', '--rm', '-v', `${app}:/app:ro`, '-v', `${volume}:/w`, '-w', '/w', 'node:22-alpine', 'sh', '-c', 'cp /app/package.json /app/package-lock.json . && npm ci --omit=dev --ignore-scripts --no-audit --no-fund');
  } catch (err) {
    docker('volume', 'rm', '-f', volume);
    throw err;
  }
  return volume;
}

function startBox(name, stores, options) {
  const app = fileURLToPath(new URL('..', import.meta.url));
  const folder = (path) => ['-v', `${join(app, path)}:/w/app/${path}:ro`];
  const inside = (url, host) => Object.assign(new URL(url), { hostname: host }).href;
  const env = {
    PORT: 3000, EVAL_ENABLED: 'true', JWT_SECRET: 'freebox-secret-that-is-long-enough-0123', PAYMENT_WEBHOOK_SECRET: process.env.PAYMENT_WEBHOOK_SECRET,
    DATABASE_URL: inside(stores.databaseUrl, 'postgres'), REDIS_URL: inside(stores.redisUrl, 'redis'),
    ...Object.fromEntries((options.env ?? '').split(',').filter(Boolean).map((pair) => pair.split(/=(.*)/s, 2))),
  };
  docker('run', '-d', '--rm', '--name', name, '--cpus', '2', '--memory', '512m', '--network', 'tomato-live_default', '-p', '127.0.0.1::3000',
    '-v', `${modulesVolume(app)}:/w`, ...folder('src'), ...folder('docs'), '-w', '/w/app',
    ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]),
    'node:22-alpine', 'node', ...(options.node ?? '').split(' ').filter(Boolean), 'src/server.js');
  return `http://${docker('port', name, '3000').split('\n')[0]}`;
}

async function runLoad(base, { orders, seconds }) {
  const sim = spawn(process.execPath, ['kit/judge-sim.mjs', '--base', base, '--orders', orders, '--seconds', seconds], { stdio: ['ignore', 'pipe', 'inherit'], timeout: LOAD_LIMIT_MS });
  let text = '';
  sim.stdout.on('data', (part) => { text += part; });
  await new Promise((resolve) => sim.on('close', resolve));
  return text;
}

async function measure(options) {
  const stores = await ownStores(Number(options.db));
  const db = createDb(stores);
  const name = `freebox-${options.db}`;
  try {
    await migrate(db);
    await db.query('TRUNCATE users CASCADE');
    docker('exec', 'tomato-live-redis-1', 'redis-cli', '-n', options.db, 'flushdb');
    const base = startBox(name, stores, options);
    for (let i = 0; !(await fetch(`${base}/healthz`).then((r) => r.ok, () => false)); i++) {
      if (i === 100) throw new Error(`The app did not start:\n${docker('logs', '--tail', '20', name)}`);
      await sleep(300);
    }
    docker('update', '--cpus', options.cpus, name); // after the start, which would take a minute at 0.1
    const before = cpuStat(name);
    const started = Date.now();
    const text = await runLoad(base, options);
    const after = cpuStat(name);
    const used = (key) => after[key] - before[key];
    const sim = parseSim(text);
    if (!sim.pass) console.log(text.slice(text.indexOf('FAIL')).slice(0, 800));
    return {
      ...sim, seconds: Math.round((Date.now() - started) / 1000),
      cpu_ms_per_request: Number((used('usage_usec') / 1000 / sim.requests).toFixed(3)),
      cpu_percent: Number((used('usage_usec') / 10_000 / ((Date.now() - started) / 1000)).toFixed(1)),
      throttled_percent: Math.round(100 * used('nr_throttled') / used('nr_periods')),
      memory: docker('stats', '--no-stream', '--format', '{{.MemUsage}}', name).split(' /')[0],
    };
  } finally {
    try { docker('rm', '-f', name); } catch { /* it never started */ }
    await db.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const text = (value) => ({ type: 'string', default: value });
  const { values: options } = parseArgs({ options: {
    db: text(), label: text('run'), out: text(), cpus: text('0.1'), orders: text('150'), seconds: text('60'), node: text(), env: text(),
  } });
  if (!(options.db >= 10 && options.db <= 15)) throw new Error('--db must be your own number from 10 to 15');
  await takeLock();
  try {
    const result = { at: new Date().toISOString(), commit: execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim(), label: options.label, cpus: options.cpus, orders: options.orders, node: options.node, env: options.env, ...await measure(options) };
    console.log(result);
    if (options.out) {
      mkdirSync(options.out, { recursive: true });
      appendFileSync(join(options.out, 'free.jsonl'), JSON.stringify(result) + '\n');
    }
  } finally {
    rmSync(LOCK, { force: true });
  }
}
