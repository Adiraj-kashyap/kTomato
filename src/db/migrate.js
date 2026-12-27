import { readdir, readFile } from 'node:fs/promises';
import { loadConfig } from '../config.js';
import { createDb } from './pool.js';

const SCHEMA = new URL('../../docs/schema.sql', import.meta.url);
const MIGRATIONS = new URL('./migrations/', import.meta.url);

export function migrate(db) {
  return db.tx(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext('tomato-live-migrate'))");
    await client.query(await readFile(SCHEMA, 'utf8'));
    await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    const applied = new Set((await client.query('SELECT name FROM schema_migrations')).map((row) => row.name));
    const pending = (await readdir(MIGRATIONS)).filter((name) => name.endsWith('.sql') && !applied.has(name)).sort();
    for (const name of pending) {
      await client.query(await readFile(new URL(name, MIGRATIONS), 'utf8'));
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [name]);
    }
    return pending;
  });
}

if (process.argv[1] === import.meta.filename) {
  const db = createDb(loadConfig());
  try {
    const applied = await migrate(db);
    console.log(`Database is up to date. New migrations: ${applied.join(', ') || 'none'}`);
  } finally {
    await db.close();
  }
}
