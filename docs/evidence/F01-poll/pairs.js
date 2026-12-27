// Runs several versions of the app at the same moment under the same polls, and compares the CPU of each process.
// Whatever else the laptop does slows all of them alike, so small differences show that freebox.js cannot see.
//   node --env-file=D:/tomato-live/.env docs/evidence/F01-poll/pairs.js name=folder name=folder ...
import { fork } from 'node:child_process';
import { appendFileSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { createDb } from '../../../src/db/pool.js';
import { ownStores } from '../../../test/dispatchWorld.js';

const RIDERS = 100, SECONDS = 25, FIRST_PORT = 3120;
const LOCK = join(tmpdir(), 'tomato-freebox.lock'); // the lock of freebox.js

if (process.send) { // a child: the app itself, which also reports its CPU time
  process.on('message', () => process.send(process.cpuUsage()));
  await import(pathToFileURL(resolve(process.argv[2], 'src/server.js')).href);
} else {
  for (;;) {
    try { writeFileSync(LOCK, String(process.pid), { flag: 'wx' }); break; } catch (err) { if (err.code !== 'EEXIST') throw err; await sleep(1000); }
  }
  try { await main(process.argv.slice(2).map((arg) => arg.split('='))); } finally { if (readFileSync(LOCK, 'utf8') === String(process.pid)) rmSync(LOCK); }
  process.exit();
}

async function main(versions) {
  const stores = await ownStores(11);
  const db = createDb(stores);
  await db.query('TRUNCATE users CASCADE'); // an order left by a test would be offered to a poller
  await db.close();
  const env = { ...process.env, DATABASE_URL: stores.databaseUrl, REDIS_URL: stores.redisUrl, NODE_ENV: 'development', EVAL_ENABLED: 'true', LOG_LEVEL: 'info' };
  const apps = versions.map(([name, folder], i) => ({ name, base: `http://127.0.0.1:${FIRST_PORT + i}`,
    child: fork(import.meta.filename, [folder], { env: { ...env, PORT: FIRST_PORT + i }, stdio: ['ignore', 'ignore', 'inherit', 'ipc'] }) }));
  try {
    for (const { base } of apps) for (let i = 0; !(await fetch(`${base}/healthz`).then((r) => r.ok, () => false)); i++) { if (i > 100) throw new Error(`${base} did not start`); await sleep(200); }
    const { riders } = await (await fetch(`${apps[0].base}/api/eval/actors`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ riders: RIDERS, restaurants: 1, customers: 1, near: { lat: 12.9, lng: 80.2 } }) })).json();
    const cpu = (app) => new Promise((done) => { app.child.once('message', ({ user, system }) => done((user + system) / 1000)); app.child.send('cpu'); });
    let polls = 0, counting = true;
    const poll = async (rider) => {
      await sleep(Math.random() * 1000);
      while (counting) {
        polls++;
        await Promise.all(apps.map(async ({ name, base }) => {
          const res = await fetch(`${base}/api/riders/${rider.id}/offers`, { headers: { authorization: `Bearer ${rider.token}` } });
          const text = await res.text();
          if (text !== '{"offers":[]}') throw new Error(`${name} answered ${res.status} ${text.slice(0, 300)}`);
        }));
        await sleep(1000);
      }
    };
    const running = Promise.all(riders.map(poll));
    await sleep(3000); // warm up
    const [before, first] = [await Promise.all(apps.map(cpu)), polls];
    await sleep(SECONDS * 1000);
    const [after, last] = [await Promise.all(apps.map(cpu)), polls];
    counting = false;
    await running;
    const ms = Object.fromEntries(apps.map(({ name }, i) => [name, Number(((after[i] - before[i]) / (last - first)).toFixed(3))]));
    console.log(last - first, 'polls each, ms CPU per poll:', ms);
    appendFileSync(join(import.meta.dirname, 'pairs.jsonl'), JSON.stringify({ at: new Date().toISOString(), polls: last - first, ms }) + '\n');
  } finally {
    apps.forEach(({ child }) => child.kill());
  }
}
