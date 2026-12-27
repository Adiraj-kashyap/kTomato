import jwt from '@fastify/jwt';
import { forbidden, unauthenticated } from '../../lib/errors.js';

export async function useJwt(app, { jwtSecret }) {
  await app.register(jwt, {
    secret: jwtSecret,
    sign: { algorithm: 'HS256', expiresIn: '7d' },
    verify: { algorithms: ['HS256'] }, // never trust the algorithm named in the token
  });
}

export const signToken = (app, { id, role }) => app.jwt.sign({ sub: id, role });

// Use these as onRequest hooks: they run before the body is read, so a bad body cannot hide a 401 or 403.
export async function authenticate(req) {
  try {
    await req.jwtVerify();
  } catch {
    throw unauthenticated('UNAUTHENTICATED', 'A valid bearer token is required');
  }
}

export const requireRole = (...roles) => async (req) => {
  if (req.user.role !== 'admin' && !roles.includes(req.user.role)) throw forbidden(`Only for: ${roles.join(', ') || 'admin'}`);
};

export const requireSelf = (param) => async (req) => {
  if (req.user.role !== 'admin' && req.params[param] !== req.user.sub) throw forbidden('This belongs to someone else');
};
