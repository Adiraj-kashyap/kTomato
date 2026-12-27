#!/usr/bin/env node
// The project's memory between tabs. State lives in kit/state.json, written only by this file.
//   next | start [Mxx] | note "text" | done [Mxx] | verify <Mxx|all> | skip Mxx "why" | block "why" | reopen Mxx "why"
import { readFileSync, writeFileSync, existsSync, appendFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..'); process.chdir(root);
const plan = JSON.parse(readFileSync('kit/plan.json', 'utf8'));
const state = existsSync('kit/state.json') ? JSON.parse(readFileSync('kit/state.json', 'utf8')) : { modules: {} };
const st = id => state.modules[id] ??= { status: 'todo' };
const mod = id => { const m = plan.modules.find(m => m.id === String(id).toUpperCase()); if (!m) die(`No module called ${id}`); return m; };
const settled = id => ['done', 'skipped'].includes(st(id).status);
const ready = m => m.deps.every(settled);
const active = () => plan.modules.find(m => st(m.id).status === 'active');
const ist = (d = new Date()) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
const logFile = id => `docs/logs/${id}.md`, learnFile = id => `docs/learn/${id}.md`, auditFile = id => `docs/audits/${id}.md`;
const die = msg => { console.error(msg); process.exit(1); };
const log = (id, line) => { if (!existsSync(logFile(id))) writeFileSync(logFile(id), `# ${id} log: ${mod(id).title}\n\n`); appendFileSync(logFile(id), `- ${ist()} ${line}\n`); };

function save() {
  writeFileSync('kit/state.json', JSON.stringify(state, null, 2) + '\n');
  const row = m => { const s = st(m.id); return `| ${m.id} | ${m.title} | ${m.points} | ${s.status} | ${m.cutoff} | ${s.finished || ''} | ${(s.note || '').replace(/\|/g, '/').slice(0, 120)} |`; };
  writeFileSync('docs/STATUS.md', `# Status\n\nWritten by \`node kit/kit.mjs\`. Do not edit by hand.\n\n| Module | What | Points | State | Cut-off (IST) | Finished | Last note |\n|---|---|---|---|---|---|---|\n${plan.modules.map(row).join('\n')}\n`);
}
function next() {
  const m = active() || plan.modules.find(m => st(m.id).status === 'todo' && ready(m));
  const left = Math.round((new Date(plan.deadline) - Date.now()) / 60000);
  console.log(`Time: ${ist()} IST. ${left > 0 ? `${Math.floor(left / 60)} h ${left % 60} min to the deadline` : 'The submission deadline has passed'}. Submit by ${ist(new Date(plan.submitBy))}.`);
  console.log(`Progress: ${plan.modules.map(m => m.id + ({ done: '+', skipped: '-', active: '>', blocked: '!', todo: '' })[st(m.id).status]).join(' ')}   (+ done, > active, ! blocked, - skipped)`);
  for (const b of plan.modules.filter(m => st(m.id).status === 'blocked')) console.log(`Blocked: ${b.id}: ${st(b.id).note}`);
  if (!m) return console.log(plan.modules.every(m => settled(m.id)) ? 'Every module is finished. Nothing left to build.' : 'Nothing can start until a blocked module is cleared: node kit/kit.mjs reopen Mxx "what changed"');
  const s = st(m.id);
  console.log(`\n${s.status === 'active' ? 'RESUME' : 'NEXT'}: ${m.id} ${m.title}  [${m.points}]  cut-off ${m.cutoff} IST${m.optional ? '  (optional, may be skipped)' : ''}`);
  if (s.note) console.log(`Hand-off note: ${s.note}`);
  if (m.optional && Date.now() > new Date(`2026-12-27T${m.cutoff}:00+05:30`)) console.log(`This optional module is past its cut-off. Skip it: node kit/kit.mjs skip ${m.id} "out of time"`);
  console.log(`Read ${m.file}, then only the files it lists.${s.status === 'active' ? ` Then read ${logFile(m.id)}.` : ` Then run: node kit/kit.mjs start ${m.id}`}`);
}
function runGate(m) {
  const out = []; let pass = true;
  for (const cmd of m.gate) {
    console.log(`\n$ ${cmd}`); const t = Date.now();
    const r = spawnSync(cmd, { shell: true, encoding: 'utf8', maxBuffer: 1 << 26 }); const text = (r.stdout || '') + (r.stderr || '');
    const tail = text.trimEnd().split('\n').slice(r.status ? -40 : -12).join('\n'); console.log(tail); out.push({ cmd, code: r.status, secs: Math.round((Date.now() - t) / 1000), tail });
    if (r.status !== 0) { pass = false; console.log(`GATE FAILED (exit ${r.status})`); break; }
  }
  return { pass, out };
}
const section = (text, name) => (text.split(new RegExp(`^## ${name}\\s*$`, 'mi'))[1] || '').split(/^## /m)[0].trim();
function paperwork(m) {
  const miss = [];
  const l = existsSync(logFile(m.id)) ? readFileSync(logFile(m.id), 'utf8') : '';
  for (const s of ['Built', 'Decisions', 'Audit', 'Known gaps', 'Next tab needs to know']) if (section(l, s).length < 10) miss.push(`${logFile(m.id)} needs a filled "## ${s}" section`);
  if (section(l, 'Audit').length >= 10 && /\[ \]/.test(section(l, 'Audit'))) miss.push(`${logFile(m.id)} has unchecked boxes under Audit. Do them, or say why they do not apply`);
  if (!['M00', 'M13'].includes(m.id)) { const f = existsSync(learnFile(m.id)) ? readFileSync(learnFile(m.id), 'utf8') : ''; if (f.length < 400) miss.push(`${learnFile(m.id)} is missing or too thin (see docs/learn/README.md)`); }
  return miss;
}

const [cmd = 'next', ...rest] = process.argv.slice(2);
switch (cmd) {
  case 'next': case 'status': next(); break;
  case 'start': {
    const m = rest[0] ? mod(rest[0]) : active() || plan.modules.find(m => st(m.id).status === 'todo' && ready(m)); if (!m) die('Nothing is ready to start.');
    if (!ready(m)) die(`${m.id} waits for ${m.deps.filter(d => !settled(d)).join(', ')}`);
    const a = active(); if (a && a.id !== m.id) die(`${a.id} is already active in another tab. Finish it, or: node kit/kit.mjs block "why"`);
    if (settled(m.id)) die(`${m.id} is ${st(m.id).status}. To change it: node kit/kit.mjs reopen ${m.id} "why"`);
    Object.assign(st(m.id), { status: 'active', started: st(m.id).started || ist() }); log(m.id, 'started'); save(); console.log(`${m.id} is active. Instructions: ${m.file}`); break;
  }
  case 'note': { const m = active() || die('No active module.'); st(m.id).note = rest.join(' '); log(m.id, rest.join(' ')); save(); console.log('Saved.'); break; }
  case 'done': {
    const m = rest[0] ? mod(rest[0]) : active() || die('No active module.'); if (st(m.id).status !== 'active') die(`${m.id} is not active.`);
    const miss = paperwork(m); if (miss.length) die(`Not done yet:\n- ${miss.join('\n- ')}`);
    const { pass, out } = runGate(m);
    appendFileSync(auditFile(m.id), `# ${m.id} gate, ${ist()} IST: ${pass ? 'PASS' : 'FAIL'}\n\n${out.map(o => `\`${o.cmd}\` exit ${o.code}, ${o.secs} s\n\n\`\`\`\n${o.tail}\n\`\`\`\n`).join('\n')}\n`);
    if (!pass) { log(m.id, 'gate failed, see ' + auditFile(m.id)); die(`\n${m.id} stays active. Fix the cause and run done again.`); }
    Object.assign(st(m.id), { status: 'done', finished: ist() }); log(m.id, 'gate passed'); save();
    console.log(`\n${m.id} is DONE. Commit, push, then stop. The next tab takes over.`); break;
  }
  case 'verify': { const ms = rest[0] === 'all' || !rest[0] ? plan.modules.filter(m => st(m.id).status === 'done') : [mod(rest[0])]; const bad = ms.filter(m => !runGate(m).pass); console.log(bad.length ? `\nRegressed: ${bad.map(m => m.id).join(', ')}` : '\nAll verified.'); process.exit(bad.length ? 1 : 0); }
  case 'skip': { const m = mod(rest[0]); if (!m.optional) die(`${m.id} is required and cannot be skipped.`); if (!rest[1]) die('Give a reason.'); Object.assign(st(m.id), { status: 'skipped', note: rest.slice(1).join(' ') }); log(m.id, 'skipped: ' + st(m.id).note); save(); next(); break; }
  case 'block': { const m = active() || die('No active module.'); if (!rest.length) die('Give a reason.'); Object.assign(st(m.id), { status: 'blocked', note: rest.join(' ') }); log(m.id, 'BLOCKED: ' + st(m.id).note); save(); next(); break; }
  case 'reopen': { const m = mod(rest[0]); const a = active(); if (a && a.id !== m.id) die(`${a.id} is active. Finish or block it first.`); Object.assign(st(m.id), { status: 'active', note: rest.slice(1).join(' ') || 'reopened' }); log(m.id, 'reopened: ' + st(m.id).note); save(); next(); break; }
  default: die('Commands: next, start, note, done, verify, skip, block, reopen');
}
