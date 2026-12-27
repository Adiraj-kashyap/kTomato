// Each second: live /healthz and an unrelated host. Every 10 s: CPU time of the live server.
//   node --env-file=.env docs/evidence/F08-live-probe/probe.js 150      beside: node kit/live.mjs --sim --max-p95 1000
import { setTimeout as sleep } from 'node:timers/promises';
const base = process.env.PUBLIC_URL.replace(/\/$/, ''), secs = Number(process.argv[2] ?? 150);
const time = async (url) => { const t = performance.now(); try { await (await fetch(url, { signal: AbortSignal.timeout(20000) })).text(); return Math.round(performance.now() - t); } catch (e) { return `ERR ${e.cause?.code ?? e.name}`; } };
const { token } = await (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@tomato.live', password: 'Tomato@123' }) })).json();
const t0 = Date.now(), at = () => String(Math.round((Date.now() - t0) / 1000)).padStart(3);
let last; const jobs = [];
const cpu = async () => { const s = at(); try { const m = await (await fetch(base + '/api/ops/metrics', { headers: { authorization: `Bearer ${token}` } })).json(); const n = m.server;
  console.log(s, 'CPU', last ? (100 * (n.cpu_s - last.cpu_s) / (n.uptime_s - last.uptime_s)).toFixed(1) + '%' : '', 'uptime', Math.round(n.uptime_s), JSON.stringify(m.orders), JSON.stringify(m.queue)); last = n; } catch (e) { console.log(s, 'CPU', e.message); } };
for (let i = 0; i < secs; i++) {
  const s = at(); jobs.push(Promise.all([time(base + '/healthz'), time('https://1.1.1.1/cdn-cgi/trace')]).then(([live, other]) => { if (live > 600 || other > 600 || typeof live === 'string' || typeof other === 'string' || i % 15 === 0) console.log(s, 'live', live, 'other', other); }));
  if (i % 10 === 0) jobs.push(cpu());
  await sleep(1000);
}
await Promise.all(jobs);
