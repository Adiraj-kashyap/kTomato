#!/usr/bin/env node
// Checks the machine before any code is written. Prints what is wrong and how to fix it.
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const bad = []; const ok = (c, name, fix) => { console.log(`${c ? '  ok  ' : '  FAIL'} ${name}`); if (!c) bad.push(`${name}: ${fix}`); };
const out = (c, a) => { const r = spawnSync(c, a, { encoding: 'utf8' }); return r.status === 0 ? (r.stdout || '').trim() : ''; };
const [maj, min] = process.versions.node.split('.').map(Number);
ok(maj > 22 || (maj === 22 && min >= 13), `Node ${process.versions.node}`, 'install Node 22.13 or newer');
ok(existsSync('.env'), '.env exists', 'copy .env.example to .env and fill it in');
if (existsSync('.env')) process.loadEnvFile('.env');
for (const k of ['DATABASE_URL', 'REDIS_URL', 'JWT_SECRET', 'PAYMENT_WEBHOOK_SECRET', 'EVAL_ENABLED', 'PUBLIC_URL']) ok(process.env[k], `.env has ${k}`, 'see .env.example');
ok((process.env.JWT_SECRET || '').length >= 32 && !/change/i.test(process.env.JWT_SECRET || ''), 'JWT_SECRET is long and random', 'node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"');
ok(existsSync('node_modules/fastify'), 'dependencies installed', 'npm ci');
ok(out('git', ['remote', 'get-url', 'origin']).includes('github.com'), 'GitHub remote is set', 'create an empty PUBLIC repo, then: git remote add origin <url>');
ok(out('git', ['check-ignore', '.env']) === '.env', '.env is git-ignored', 'restore .gitignore');
ok(out('git', ['config', 'core.hooksPath']) === 'kit/githooks', 'secret-scanning commit hook is on', 'git config core.hooksPath kit/githooks');
if (existsSync('node_modules/pg')) {
  try { const { default: pg } = await import('pg'); const c = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 4000 }); await c.connect(); await c.query('select 1'); await c.end(); ok(true, 'Postgres answers'); } catch (e) { ok(false, 'Postgres answers', `docker compose up -d (${e.message || e.code})`); }
  try { const { default: Redis } = await import('ioredis'); const r = new Redis(process.env.REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 0, connectTimeout: 4000, retryStrategy: null }); r.on('error', () => {}); await r.connect(); await r.ping(); r.disconnect(); ok(true, 'Redis answers'); } catch (e) { ok(false, 'Redis answers', `docker compose up -d (${e.message || e.code})`); }
}
if (!process.env.OPENROUTER_API_KEY) console.log('  note  OPENROUTER_API_KEY is empty. Needed for M09, not before.');
console.log(bad.length ? `\nFix these:\n- ${bad.join('\n- ')}` : '\nReady.'); process.exit(bad.length ? 1 : 0);
