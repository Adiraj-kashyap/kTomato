import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { compare, report } from '../../../scripts/compare.js';
import { signToken, useJwt } from '../../../src/modules/auth/guards.js';

const app = Fastify();
await useJwt(app, { jwtSecret: 'bench-secret-that-is-long-enough-0123' });
await app.ready();
const tokens = Array.from({ length: 100 }, () => signToken(app, { id: randomUUID(), role: 'rider' })); // the judges' 100 riders
const VERIFIES = 100; // one is too short to time alone

const cache = new Map();
function cached(token) {
  const known = cache.get(token);
  if (known && known.exp * 1000 > Date.now()) return known;
  const user = app.jwt.verify(token);
  if (cache.size >= 1000) cache.delete(cache.keys().next().value);
  cache.set(token, user);
  return user;
}

const all = (verify) => async () => { for (let i = 0; i < VERIFIES; i++) verify(tokens[i]); };
const run = await compare({
  dir: import.meta.dirname, where: 'laptop, 100 checks per call', inUse: 'verify_every_time',
  variants: { verify_every_time: all((token) => app.jwt.verify(token)), cached: all(cached) },
});
console.log(run.ms, 'winner:', run.winner ?? 'none', run.p95ByRound);
report();
await app.close();
