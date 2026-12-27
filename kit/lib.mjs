import { spawn } from 'node:child_process';
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const args = () => { const o = {}; const v = process.argv.slice(2); for (let i = 0; i < v.length; i++) if (v[i].startsWith('--')) o[v[i].slice(2)] = v[i + 1] && !v[i + 1].startsWith('--') ? v[++i] : true; return o; };
export const api = base => async (method, path, { token, headers = {}, body, raw } = {}) => {
  const payload = raw ?? (body === undefined ? undefined : JSON.stringify(body));
  const res = await fetch(base + path, { method, body: payload, signal: AbortSignal.timeout(20000), headers: { ...(payload !== undefined ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers } });
  const text = await res.text(); let parsed = null; try { parsed = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, headers: res.headers, text, body: parsed };
};
export async function spawnServer(entry = process.env.KIT_ENTRY || 'src/server.js') {
  const port = 4000 + Math.floor(Math.random() * 900); const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['--no-warnings', '--env-file-if-exists=.env', entry], { env: { ...process.env, PORT: String(port), EVAL_ENABLED: 'true', LOG_LEVEL: process.env.LOG_LEVEL || 'warn', ...(args().ttl ? { OFFER_TTL_SECONDS: String(args().ttl) } : {}) }, stdio: ['ignore', 'inherit', 'inherit'] });
  let gone = false; child.on('exit', c => { gone = true; if (c) console.error(`server exited with code ${c}`); });
  const stop = () => { if (!gone) child.kill(); }; process.on('exit', stop);
  for (let i = 0; i < 150; i++) { if (gone) break; try { if ((await fetch(base + '/healthz')).ok) return { base, stop }; } catch { /* not up yet */ } await sleep(200); }
  stop(); console.error('Server did not answer /healthz within 30 s. Are Postgres and Redis up? (docker compose up -d)'); process.exit(1);
}
