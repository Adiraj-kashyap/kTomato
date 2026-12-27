#!/usr/bin/env node
// Fails when the page would be slow: first-load JS over 60 KB gzip, any single file over 260 KB gzip.
import { readFileSync, readdirSync, statSync } from 'node:fs'; import { gzipSync } from 'node:zlib'; import { join } from 'node:path';
const html = readFileSync('public/index.html', 'utf8'); const files = readdirSync('public', { recursive: true }).map(String).filter(f => statSync(join('public', f)).isFile());
const kb = f => gzipSync(readFileSync(join('public', f))).length / 1024; const bad = [];
const first = [...html.matchAll(/(?:src|href)="\/?([^"]+\.(?:js|css))"/g)].map(m => m[1]); const total = first.reduce((s, f) => s + kb(f), 0);
console.log(`first load: ${total.toFixed(1)} KB gzip (${first.join(', ')})`); if (total > 60) bad.push('first load is over 60 KB. Three.js must load through a dynamic import() after first paint');
for (const f of files) { const k = kb(f); if (k > 260) bad.push(`${f} is ${k.toFixed(0)} KB gzip`); }
console.log(bad.length ? `FAIL\n- ${bad.join('\n- ')}` : 'PASS'); process.exit(bad.length ? 1 : 0);
