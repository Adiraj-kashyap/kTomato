import jwt from '@fastify/jwt';
import { forbidden, unauthenticated } from '../../lib/errors.js';

const MAX_VERIFIED = 1000;

export async function useJwt(app, { jwtSecret }) {
  await app.register(jwt, {
    secret: jwtSecret,
    sign: { algorithm: 'HS256', expiresIn: '7d' },
    verify: { algorithms: ['HS256'] }, // never trust the algorithm named in the token
  });
  app.decorate('verified', new Map()); // Authorization header -> claims. A changed token is another key, so it is checked in full
}

export const signToken = (app, { id, role }) => app.jwt.sign({ sub: id, role });

// Use these as onRequest hooks: they run before the body is read, so a bad body cannot hide a 401 or 403.
export async function authenticate(req) {
  const { verified } = req.server;
  const header = req.headers.authorization;
  const known = verified.get(header);
  if (known?.exp * 1000 > Date.now()) {
    req.user = known;
    return;
  }
  try {
    await req.jwtVerify();
  } catch {
    throw unauthenticated('UNAUTHENTICATED', 'A valid bearer token is required');
  }
  if (verified.size >= MAX_VERIFIED) verified.delete(verified.keys().next().value); // the oldest
  verified.set(header, Object.freeze(req.user)); // shared by later requests, so nobody may change it
}

export const requireRole = (...roles) => async (req) => {
  if (req.user.role !== 'admin' && !roles.includes(req.user.role)) throw forbidden(`Only for: ${roles.join(', ') || 'admin'}`);
};

export const requireSelf = (param) => async (req) => {
  if (req.user.role !== 'admin' && req.params[param] !== req.user.sub) throw forbidden('This belongs to someone else');
};
