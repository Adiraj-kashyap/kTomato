// If a tab is about to end with changed code but no hand-off, ask once for the note. Never blocks twice.
import { readFileSync, existsSync, statSync } from 'node:fs'; import { execFileSync } from 'node:child_process'; import { dirname, join } from 'node:path'; import { fileURLToPath } from 'node:url';
try {
  const input = JSON.parse(readFileSync(0, 'utf8') || '{}'); if (input.stop_hook_active) process.exit(0);
  process.chdir(join(dirname(fileURLToPath(import.meta.url)), '..', '..'));
  const s = existsSync('kit/state.json') ? JSON.parse(readFileSync('kit/state.json', 'utf8')) : { modules: {} }; const id = Object.keys(s.modules).find(k => s.modules[k].status === 'active'); if (!id) process.exit(0);
  const changed = execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], { encoding: 'utf8' }).split('\n').map(l => l.slice(3)).filter(f => /^(src|test|web|scripts)\//.test(f) && existsSync(f));
  const log = `docs/logs/${id}.md`; const logged = existsSync(log) ? statSync(log).mtimeMs : 0;
  if (changed.some(f => statSync(f).mtimeMs > logged + 1000)) console.log(JSON.stringify({ decision: 'block', reason: `${id} is still active and code changed after the last log entry. If the module is finished, run: node kit/kit.mjs done. If not, run: node kit/kit.mjs note "what works, what is left, the exact next step". Then stop.` }));
} catch { /* a broken hook must never trap the session */ }
