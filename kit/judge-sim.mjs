#!/usr/bin/env node
// Copy of what the brief says the judges run: 100 riders, 300 orders in 2 minutes, zero double assignment.
// It plays dirty on purpose: every offer is accepted twice in parallel, and a second rider tries to steal it.
//   node kit/judge-sim.mjs --spawn            local
//   node kit/judge-sim.mjs --base https://... live
//   --riders 100 --orders 300 --seconds 120 --capacity 2
import { createHmac, randomUUID } from 'node:crypto';
import { spawnServer, args, api, sleep } from './lib.mjs';
const a = args(); const n = (k, d) => Number(a[k] ?? d);
const RIDERS = n('riders', 100), ORDERS = n('orders', 300), SECS = n('seconds', 120), CAP = n('capacity', 2);
const SECRET = process.env.PAYMENT_WEBHOOK_SECRET || 'whsec_aiopen_r2_test';
const server = a.spawn ? await spawnServer() : null; const base = a.base || server?.base || 'http://localhost:3000'; const call0 = api(base);
const lat = {}, errs = {}; const rec = (k, ms) => (lat[k] ??= []).push(ms);
const call = async (kind, ...r) => { const t = performance.now(); try { const x = await call0(...r); rec(kind, performance.now() - t); if (x.status >= 500) errs[`${kind} ${x.status}`] = (errs[`${kind} ${x.status}`] || 0) + 1; return x; } catch (e) { errs[`${kind} ${e.name}`] = (errs[`${kind} ${e.name}`] || 0) + 1; return { status: 0, body: null, text: e.message }; } };
const pct = (v, p) => { const s = [...v].sort((x, y) => x - y); return s.length ? Math.round(s[Math.min(s.length - 1, Math.floor(s.length * p))]) : NaN; };

const near = { lat: 12.9 + Math.random() * 0.2, lng: 80.1 + Math.random() * 0.2 };
const w = (await call0('POST', '/api/eval/actors', { body: { riders: RIDERS, restaurants: 10, customers: 50, near, rider_capacity: CAP } })).body;
if (!w?.riders) { console.error('eval/actors failed', w); process.exit(1); }
const problems = [], owner = new Map(), load = new Map(), readyAt = new Map(), seenAt = new Map(), acceptedAt = new Map(), delivered = new Set(); let maxLoad = 0, stop = false;

async function placeOrder(i) {
  const c = w.customers[i % w.customers.length], s = w.restaurants[i % w.restaurants.length];
  const o = (await call('create', 'POST', '/api/orders', { token: c.token, headers: { 'Idempotency-Key': randomUUID() }, body: { restaurant_id: s.id, items: [{ name: 'Dosa', qty: 1, price: 90 }], drop: { lat: near.lat + 0.01, lng: near.lng + 0.01 } } })).body;
  if (!o?.id) return problems.push(`order ${i} was not created: ${JSON.stringify(o)}`);
  const raw = JSON.stringify({ id: 'evt_' + randomUUID(), type: 'payment.succeeded', data: { order_id: o.id, amount: o.total } }); const ts = Math.floor(Date.now() / 1000);
  await call('webhook', 'POST', '/api/payments/webhook', { raw, headers: { 'X-Signature': `t=${ts},v1=${createHmac('sha256', SECRET).update(`${ts}.${raw}`).digest('hex')}` } });
  await call('status', 'POST', `/api/orders/${o.id}/status`, { token: s.token, body: { status: 'ACCEPTED' } });
  readyAt.set(o.id, Date.now()); const r = await call('status', 'POST', `/api/orders/${o.id}/status`, { token: s.token, body: { status: 'READY' } });
  if (r.status !== 200) problems.push(`READY failed: ${r.status} ${r.text}`);
  orders.push({ id: o.id, c });
}
const orders = [];
async function deliver(r, id) {
  await sleep(500 + Math.random() * 3000); const p = await call('status', 'POST', `/api/orders/${id}/status`, { token: r.token, body: { status: 'PICKED_UP' } });
  await sleep(1000 + Math.random() * 6000); load.set(r.id, load.get(r.id) - 1);
  const d = await call('status', 'POST', `/api/orders/${id}/status`, { token: r.token, body: { status: 'DELIVERED' } });
  if (p.status === 200 && d.status === 200) delivered.add(id); else problems.push(`rider could not finish ${id}: pickup ${p.status}, deliver ${d.status}`);
}
async function rider(r, i) {
  const thief = w.riders[(i + 1) % w.riders.length]; let last = 0; await sleep(Math.random() * 1000);
  while (!stop) {
    if (Date.now() - last > 5000) { last = Date.now(); await call('ping', 'POST', `/api/riders/${r.id}/location`, { token: r.token, body: { lat: near.lat + (Math.random() - 0.5) * 0.02, lng: near.lng + (Math.random() - 0.5) * 0.02 } }); }
    const fs = (await call('offers', 'GET', `/api/riders/${r.id}/offers`, { token: r.token })).body?.offers || [];
    for (const f of fs) {
      if (!seenAt.has(f.order_id)) seenAt.set(f.order_id, Date.now());
      const acc = (x, y) => call('accept', 'POST', `/api/riders/${x.id}/offers/${f.offer_id}/accept`, { token: y.token });
      const [x, y, z, v] = await Promise.all([acc(r, r), acc(r, r), RIDERS > 1 ? acc(thief, thief) : { status: 403 }, RIDERS > 1 ? acc(r, thief) : { status: 403 }]);
      if (z.status < 300 && z.status) problems.push(`rider ${thief.id} stole offer ${f.offer_id}`); if (v.status < 300 && v.status) problems.push(`token of ${thief.id} worked on ${r.id}`);
      const wins = [x, y].filter(q => q.status >= 200 && q.status < 300).length;
      if (wins > 1) problems.push(`offer ${f.offer_id} accepted twice`);
      if (wins) { if (owner.has(f.order_id)) problems.push(`DOUBLE ASSIGNMENT: order ${f.order_id} went to ${owner.get(f.order_id)} and ${r.id}`); owner.set(f.order_id, r.id); acceptedAt.set(f.order_id, Date.now()); const l = (load.get(r.id) || 0) + 1; load.set(r.id, l); maxLoad = Math.max(maxLoad, l); if (l > CAP) problems.push(`OVER CAPACITY: rider ${r.id} holds ${l} of ${CAP}`); deliver(r, f.order_id); }
    }
    await sleep(1000);
  }
}
console.log(`${RIDERS} riders, ${ORDERS} orders over ${SECS} s against ${base}`);
const t0 = Date.now(); const loops = w.riders.map(rider); const placing = [];
for (let i = 0; i < ORDERS; i++) { placing.push(placeOrder(i)); await sleep(Math.max(0, t0 + (i + 1) * SECS * 1000 / ORDERS - Date.now())); }
await Promise.all(placing); const end = Date.now() + 60000; while (delivered.size < ORDERS && Date.now() < end) await sleep(500); stop = true; await Promise.all(loops);
for (const o of orders) { const x = (await call('read', 'GET', `/api/orders/${o.id}`, { token: o.c.token })).body; if (owner.has(o.id) && x?.rider_id !== owner.get(o.id)) problems.push(`order ${o.id}: server says ${x?.rider_id}, accept was won by ${owner.get(o.id)}`); if (x?.status !== 'DELIVERED') problems.push(`order ${o.id} ended as ${x?.status}`); }

const wait = [...seenAt].map(([k, v]) => v - readyAt.get(k)); const acc = [...acceptedAt].map(([k, v]) => v - readyAt.get(k));
console.log(`\ndelivered ${delivered.size}/${ORDERS}, highest load ${maxLoad}/${CAP}, took ${Math.round((Date.now() - t0) / 1000)} s`);
console.log(`READY to offer seen (riders poll every 1 s): p50 ${pct(wait, .5)} ms, p95 ${pct(wait, .95)} ms`); console.log(`READY to accepted: p50 ${pct(acc, .5)} ms, p95 ${pct(acc, .95)} ms`);
console.table(Object.fromEntries(Object.entries(lat).map(([k, v]) => [k, { calls: v.length, p50: pct(v, .5), p95: pct(v, .95), p99: pct(v, .99) }])));
if (Object.keys(errs).length) { console.log('server errors:', errs); problems.push('5xx or network errors, see above'); }
if (a['max-p95']) for (const [k, v] of Object.entries(lat)) if (pct(v, .95) > Number(a['max-p95'])) problems.push(`${k} p95 ${pct(v, .95)} ms is over ${a['max-p95']} ms`);
console.log(problems.length ? `\nFAIL: ${problems.length} problem(s)\n${problems.slice(0, 15).join('\n')}` : '\nPASS: zero double assignment, nobody over capacity, everything delivered');
server?.stop(); process.exit(problems.length ? 1 : 0);
