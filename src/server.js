import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { createDb } from './db/pool.js';
import { createRedis } from './redis.js';

const config = loadConfig();
const db = createDb(config);
const redis = createRedis(config);
const app = await buildApp({ config, db, redis });

let closing = false;
async function shutdown(signal) {
  if (closing) return;
  closing = true;
  app.log.info(`${signal}: closing`);
  setTimeout(() => process.exit(1), 9000).unref(); // the host kills us soon after this
  await app.close();
  redis.close();
  await db.close();
}
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => shutdown(signal).catch((err) => { app.log.error(err); process.exit(1); }));
}

await app.listen({ host: '0.0.0.0', port: config.port });
