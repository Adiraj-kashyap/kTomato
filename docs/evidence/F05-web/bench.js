// Bytes per visit from the build, then frames, draw calls and CPU of the page in a real Chrome.
// Run: npm run build && node docs/evidence/F05-web/bench.js --label "<idea>"
// --bytes skips the frames, --plain serves without the compressed files, --shot <file.png> saves a picture.
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { brotliDecompressSync } from 'node:zlib';
import fastifyStatic from '@fastify/static';
import Fastify from 'fastify';
import { createServer } from 'vite';

const { values: args } = parseArgs({ options: { label: { type: 'string', default: '' }, shot: { type: 'string' }, bytes: { type: 'boolean' }, plain: { type: 'boolean' } } });
const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const SECONDS = 5, PORT = 5174;
const near = { lat: 12.9716, lng: 80.2209 };
const people = (n, name) => Array.from({ length: n }, (_, i) => ({
  id: `${name}${i}`, token: 't', lat: near.lat + 0.006 * Math.sin(i * 2), lng: near.lng + 0.006 * Math.cos(i * 3),
}));

// Two visits by one browser to the built page, served as the app will serve it. Counts bytes on the sockets, headers included.
async function visits() {
  for (const f of readdirSync('public', { recursive: true }).filter(f => f.endsWith('.br'))) {
    const file = join('public', f);
    if (!brotliDecompressSync(readFileSync(file)).equals(readFileSync(file.slice(0, -3)))) throw new Error(`${f} differs from its original`);
  }
  const app = Fastify();
  await app.register(fastifyStatic, {
    root: resolve('public'), preCompressed: !args.plain, cacheControl: false,
    setHeaders: (reply, path) => reply.header('cache-control', /[\\/]assets[\\/]/.test(path) ? 'public, max-age=31536000, immutable' : 'no-cache'),
  });
  app.get('/healthz', async () => ({ status: 'ok' }));
  const sockets = new Set();
  let requests = 0;
  app.server.on('connection', s => sockets.add(s));
  app.server.on('request', () => requests++);
  await app.listen({ port: PORT + 1 });
  const browser = await chrome();
  const counted = [];
  let before = { sent: 0, requests: 0 };
  for (let visit = 0; visit < 2; visit++) {
    await browser.send('Page.navigate', { url: `http://localhost:${PORT + 1}/` });
    await wait(4000);
    const { result: map } = await browser.send('Runtime.evaluate', { expression: `document.getElementById('map').className`, returnByValue: true });
    if (map.value !== 'shown') throw new Error('the city did not load, so the bytes are not complete');
    const total = { sent: [...sockets].reduce((sum, s) => sum + s.bytesWritten, 0), requests };
    counted.push({ bytes: total.sent - before.sent, requests: total.requests - before.requests });
    before = total;
    await browser.send('Page.navigate', { url: 'about:blank' });
  }
  browser.close();
  app.server.closeAllConnections();
  await app.close();
  return { first: counted[0], second: counted[1] };
}

// Only the bench stubs the API. It measures the page, not the server.
const stub = {
  name: 'stub-api',
  configureServer({ middlewares }) {
    const json = body => (req, res) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body)); };
    middlewares.use('/healthz', json({ status: 'ok' }));
    middlewares.use('/api/eval/actors', json({ riders: people(12, 'r'), restaurants: people(4, 'k'), customers: people(8, 'c') }));
  },
};

async function chrome() {
  const profile = mkdtempSync(join(tmpdir(), 'f05-'));
  const child = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--window-size=1440,900', '--no-first-run', 'about:blank'], { stdio: 'ignore' });
  const portFile = join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !existsSync(portFile); i++) await wait(100);
  await wait(300);
  const port = readFileSync(portFile, 'utf8').split('\n')[0];
  const page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === 'page');
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((ok, no) => { socket.onopen = ok; socket.onerror = no; });
  const waiting = new Map();
  let id = 0;
  socket.onmessage = ({ data }) => { const m = JSON.parse(data); waiting.get(m.id)?.(m); waiting.delete(m.id); };
  const send = (method, params) => new Promise((ok, no) => {
    waiting.set(++id, m => (m.error ? no(new Error(m.error.message)) : ok(m.result)));
    socket.send(JSON.stringify({ id, method, params }));
  });
  return { send, close: () => child.kill() };
}

const COUNT = `
  window.seen = { frames: 0, draws: 0, gaps: [] };
  let frameOpen = false, last = 0;
  for (const name of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) {
    const real = WebGL2RenderingContext.prototype[name];
    WebGL2RenderingContext.prototype[name] = function (...a) {
      seen.draws++;
      if (!frameOpen) {
        frameOpen = true; seen.frames++;
        const now = performance.now(); if (last) seen.gaps.push(now - last); last = now;
        queueMicrotask(() => { frameOpen = false; });
      }
      return real.apply(this, a);
    };
  }`;

async function measure({ send }, before = '') {
  const run = async expression => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  if (before) await run(before);
  await wait(5500); // threads, pins and fades from the step before must have come to rest
  const cpu = async () => (await send('Performance.getMetrics')).metrics.find(m => m.name === 'TaskDuration').value;
  await run('Object.assign(seen, { frames: 0, draws: 0, gaps: [] }), 0');
  const start = await cpu();
  await wait(SECONDS * 1000);
  const busy = await cpu() - start;
  const { frames, draws, gaps } = await run('seen');
  gaps.sort((a, b) => a - b);
  return {
    fps: +(frames / SECONDS).toFixed(1), draws_per_frame: frames ? +(draws / frames).toFixed(1) : 0,
    gap_p95_ms: gaps.length ? +gaps[Math.floor(gaps.length * 0.95)].toFixed(1) : null,
    cpu_ms_per_s: +(busy * 1000 / SECONDS).toFixed(1),
  };
}

const result = { at: new Date().toISOString(), label: args.label, visits: await visits() };
if (!args.bytes) {
  const server = await createServer({ root: 'web', configFile: false, logLevel: 'error', plugins: [stub], server: { port: PORT, strictPort: true } });
  await server.listen();
  const browser = await chrome();
  try {
    const { send } = browser;
    await send('Page.enable');
    await send('Performance.enable');
    await send('Page.addScriptToEvaluateOnNewDocument', { source: COUNT });
    await send('Page.navigate', { url: `http://localhost:${PORT}/` });
    await wait(4000);
    result.gpu = (await send('Runtime.evaluate', { returnByValue: true, expression: `(() => { const g = document.createElement('canvas').getContext('webgl2'); const e = g.getExtension('WEBGL_debug_renderer_info'); return g.getParameter(e.UNMASKED_RENDERER_WEBGL); })()` })).result.value;
    result.empty = await measure(browser);
    result.standing = await measure(browser, `document.getElementById('rush').click()`);
    // A 5 s ping for each rider, as the demo will send. Two threads are strung.
    result.moving = await measure(browser, `import('/board.js').then(({ board }) => {
      const [k] = board.kitchens.values(), [a, b] = board.riders.values();
      for (const [id, r] of [['o1', a], ['o2', b]]) board.orders.set(id, { id, status: 'READY', total: 1, restaurant_id: k.id, rider_id: r.id, pickup: k, drop: k });
      window.walk = setInterval(() => { for (const r of board.riders.values()) { r.lat += (Math.random() - 0.5) / 500; r.lng += (Math.random() - 0.5) / 500; } }, 5000);
    })`);
    if (args.shot) {
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(resolve(args.shot), Buffer.from(data, 'base64'));
    }
  } finally {
    browser.close();
    await server.close();
  }
}
appendFileSync(join(import.meta.dirname, 'runs.jsonl'), JSON.stringify(result) + '\n');
console.log(JSON.stringify(result, null, 1));
process.exit(0);
