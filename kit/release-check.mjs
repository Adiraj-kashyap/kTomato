#!/usr/bin/env node
// Everything on the brief's "Before you submit" list that a script can check.
import { existsSync, readFileSync } from 'node:fs'; import { execFileSync } from 'node:child_process'; import { scan } from './secrets.mjs';
const bad = []; const ok = (c, name) => { console.log(`${c ? '  ok  ' : '  FAIL'} ${name}`); if (!c) bad.push(name); }; const read = f => existsSync(f) ? readFileSync(f, 'utf8') : '';
const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 1 << 29 });
const readme = read('README.md'), arch = read('ARCHITECTURE.md');
for (const [re, n] of [[/## .*setup/i, 'setup'], [/\.env\.example/, '.env.example'], [/## .*test logins/i, 'test logins'], [/## .*feature status/i, 'feature status'], [/## .*AI usage/i, 'AI usage log'], [/https:\/\/(?!github\.com)[\w.-]+/, 'live link'], [/\/docs/, 'link to /docs'], [/track/i, 'tracking channel documented']]) ok(re.test(readme), `README.md has ${n}`);
for (const [re, n] of [[/```mermaid/, 'a diagram'], [/## .*data model/i, 'data model'], [/## .*trade-?offs/i, 'trade-offs'], [/double assignment/i, 'double assignment answer'], [/after (the )?(timeout|expir)|late accept/i, 'late accept answer'], [/location writes/i, 'how location writes scale']]) ok(re.test(arch), `ARCHITECTURE.md has ${n}`);
ok(!/\b(TODO|FIXME|lorem ipsum)\b/i.test(readme + arch), 'no TODO left in the docs');
ok(!git('log', '--all', '--name-only', '--pretty=format:').split('\n').some(f => /(^|\/)\.env$/.test(f)), '.env was never committed');
const found = scan(git('log', '--all', '-p', '--no-color', '--', '.', ':(exclude)package-lock.json')); ok(!found.length, `no secrets in git history${found.length ? ': ' + found.join(', ') : ''}`);
ok(!git('status', '--porcelain', '--', 'src', 'test', 'web', 'README.md', 'ARCHITECTURE.md').trim(), 'code and docs are committed');
try { git('fetch', '-q', 'origin'); ok(git('rev-parse', 'HEAD').trim() === git('rev-parse', '@{u}').trim(), 'latest commit is pushed'); } catch { ok(false, 'branch tracks origin and is pushed'); }
try { const m = git('remote', 'get-url', 'origin').trim().match(/github\.com[:/](.+?)(?:\.git)?$/); const r = await fetch(`https://github.com/${m[1]}`, { redirect: 'manual' }); ok(r.status === 200, 'repo page opens without a login'); } catch { ok(false, 'repo page opens without a login'); }
console.log(bad.length ? `\n${bad.length} to fix` : '\nReady to submit.'); process.exit(bad.length ? 1 : 0);
