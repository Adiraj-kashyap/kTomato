import { execFileSync } from 'node:child_process'; import { scan } from '../secrets.mjs';
const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 1 << 27 });
const files = git('diff', '--cached', '--name-only', '--diff-filter=ACMR').split('\n').filter(Boolean);
const bad = files.filter(f => /(^|\/)\.env(\.|$)/.test(f) && !f.endsWith('.env.example')).map(f => `${f}: env files are never committed`);
const added = git('diff', '--cached', '-U0', '--no-color').split('\n').filter(l => l.startsWith('+') && !l.startsWith('+++')).map(l => l.slice(1)).join('\n');
for (const s of scan(added)) bad.push(`staged changes contain a ${s}`);
if (bad.length) { console.error(`Commit stopped.\n- ${bad.join('\n- ')}`); process.exit(1); }
