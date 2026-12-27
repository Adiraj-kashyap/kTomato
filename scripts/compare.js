// Measures alternatives against each other and stores the raw numbers.
// Usage from docs/evidence/Exx-name/bench.js: see docs/evidence/README.md
import { appendFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { cpus } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const EVIDENCE = fileURLToPath(new URL('../docs/evidence/', import.meta.url));
const round = (n) => Math.round(n * 1000) / 1000;

export function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)];
}

// A variant wins only if it had the lowest p95 in every round. Otherwise the gap is noise.
export function pickWinner(p95ByRound) {
  const best = p95ByRound.map((r) => Object.keys(r).reduce((a, b) => (r[b] < r[a] ? b : a)));
  return best.every((name) => name === best[0]) ? best[0] : null;
}

function commit() {
  try {
    const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return git('rev-parse', '--short', 'HEAD') + (git('status', '--porcelain') ? '+uncommitted' : '');
  } catch {
    return 'no commit yet';
  }
}

async function timeCalls(fn, count) {
  const times = [];
  for (let i = 0; i < count; i++) {
    const start = performance.now();
    await fn(i);
    times.push(performance.now() - start);
  }
  return times;
}

// variants: { name: async (i) => work }. dir: the experiment's folder.
export async function compare({ dir, inUse, where, variants, calls = 200, rounds = 5 }) {
  const names = Object.keys(variants);
  if (names.length < 2 || !names.includes(inUse)) throw new Error('Need two variants, and inUse must be one of them');
  const all = Object.fromEntries(names.map((n) => [n, []]));
  const p95ByRound = [];
  for (const name of names) await timeCalls(variants[name], Math.ceil(calls / 10)); // warm up, not recorded
  for (let r = 0; r < rounds; r++) {
    const p95 = {};
    // Reversing the order each round stops one variant from always running first.
    for (const name of r % 2 ? [...names].reverse() : names) {
      const times = await timeCalls(variants[name], calls);
      all[name].push(...times);
      p95[name] = round(percentile(times, 0.95));
    }
    p95ByRound.push(p95);
  }
  const ms = Object.fromEntries(names.map((n) => [n, { p50: round(percentile(all[n], 0.5)), p95: round(percentile(all[n], 0.95)) }]));
  const run = {
    at: new Date().toISOString(), commit: commit(), where, cpu: cpus()[0]?.model.trim(), node: process.version,
    calls, rounds, inUse, winner: pickWinner(p95ByRound), ms, p95ByRound,
  };
  appendFileSync(join(dir, 'runs.jsonl'), JSON.stringify(run) + '\n');
  return run;
}

export function report(root = EVIDENCE) {
  const rows = [];
  for (const name of readdirSync(root).sort()) {
    const file = join(root, name, 'runs.jsonl');
    if (!existsSync(file)) continue;
    const last = JSON.parse(readFileSync(file, 'utf8').trim().split('\n').at(-1));
    for (const [variant, t] of Object.entries(last.ms)) {
      const notes = [variant === last.inUse && 'in use', variant === last.winner && 'faster'].filter(Boolean).join(', ');
      rows.push(`| [${name}](${name}/README.md) | ${variant} | ${t.p50} | ${t.p95} | ${notes} | ${last.where} | ${last.commit} | ${last.at.slice(0, 10)} |`);
    }
    if (!last.winner) rows.push(`| ${name} | no clear winner: the rounds disagree | | | | | | |`);
  }
  const head = '# Measured results\n\nWritten by `node scripts/compare.js`. Do not edit. Latest run of each experiment, times in ms.\n\n';
  const table = '| Experiment | Option | p50 | p95 | Notes | Where | Commit | Date |\n|---|---|---|---|---|---|---|---|\n';
  writeFileSync(join(root, 'RESULTS.md'), head + (rows.length ? table + rows.join('\n') : 'Nothing measured yet.') + '\n');
  return rows;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(`${report().length} rows written to docs/evidence/RESULTS.md`);
}
