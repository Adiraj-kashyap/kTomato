import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { createDb } from './db/pool.js';
import { createDispatchQueue } from './modules/dispatch/queue.js';
import { startSweeper } from './modules/dispatch/sweeper.js';
import { startSurge } from './modules/dispatch/surge.js';
import { startWorker } from './modules/dispatch/worker.js';
import { createRedis } from './redis.js';

const config = loadConfig();
const db = createDb(config);
const redis = createRedis(config);
const queue = createDispatchQueue(redis);
const deps = { config, db, redis, queue };
const app = await buildApp(deps);
const worker = startWorker(deps);
const stopSweeper = startSweeper(deps);
const stopSurge = config.surge ? startSurge(deps) : () => {};

let closing = false;
async function shutdown(signal) {
  if (closing) return;
  closing = true;
  app.log.info(`${signal}: closing`);
  setTimeout(() => process.exit(1), 9000).unref(); // the host kills us soon after this
  stopSweeper();
  stopSurge();
  await app.close();
  await worker.close(); // waits for running jobs
  await queue.close();
  redis.close();
  await db.close();
}
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => shutdown(signal).catch((err) => { app.log.error(err); process.exit(1); }));
}

await app.listen({ host: '0.0.0.0', port: config.port });
