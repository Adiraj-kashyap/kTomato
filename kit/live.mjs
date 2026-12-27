#!/usr/bin/env node
// Runs the same checks against the deployed app. PUBLIC_URL comes from .env.
import { existsSync } from 'node:fs'; import { spawnSync } from 'node:child_process';
if (existsSync('.env')) process.loadEnvFile('.env');
const base = (process.env.PUBLIC_URL || '').replace(/\/$/, '');
if (!/^https:\/\//.test(base)) { console.error('PUBLIC_URL in .env must be the https address of the deployed app. See docs/DEPLOY.md.'); process.exit(1); }
// Render sets RENDER_GIT_COMMIT, /healthz returns it, so we never test yesterday's code by accident.
const git = (...a) => (spawnSync('git', a, { encoding: 'utf8' }).stdout || '').trim(); const want = git('rev-parse', '--verify', '-q', '@{u}'); let told = false;
for (let i = 0; ; i++) { try { const r = await fetch(base + '/healthz', { signal: AbortSignal.timeout(10000) }); const live = r.ok ? (await r.json()).commit : null; if (r.ok && (!live || !want || want.startsWith(live) || live.startsWith(want))) break; if (r.ok && !told) { told = true; console.log(`Live runs ${live.slice(0, 7)}, waiting for ${want.slice(0, 7)} to deploy`); } } catch { /* waking up or deploying */ } if (i > 120) { console.error(`${base}/healthz never answered with the pushed commit. Check the deploy log on Render`); process.exit(1); } await new Promise(r => setTimeout(r, 5000)); }
const argv = process.argv.slice(2); const sim = argv.includes('--sim');
process.exit(spawnSync(process.execPath, [sim ? 'kit/judge-sim.mjs' : 'kit/contract-check.mjs', '--base', base, ...argv.filter(x => x !== '--sim')], { stdio: 'inherit' }).status ?? 1);
