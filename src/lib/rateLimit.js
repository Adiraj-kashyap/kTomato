import rateLimit from '@fastify/rate-limit';
import { AppError } from './errors.js';

// Requests per user and minute. A route with its own number counts alone, all others share one counter.
export const LIMITS = Object.freeze({ support: 20, createOrder: 60, location: 120, other: 600 });

export const limit = (max) => ({ rateLimit: { max } });

// Register before the routes: it adds itself to each route defined later.
export const useRateLimit = (app, { redis: { commands } }) => app.register(rateLimit, {
  redis: commands,
  nameSpace: 'limit:',
  max: LIMITS.other,
  timeWindow: 60_000,
  hook: 'preHandler', // the default runs before the token is read and would only know the IP, which all judges share
  keyGenerator: (req) => req.user?.sub,
  // No user: health, login, webhook and test hook. Without Redis everyone passes, and nobody waits for a timeout.
  allowList: (req) => !req.user || commands.status !== 'ready',
  skipOnError: true,
  errorResponseBuilder: (req, { max, after }) => new AppError(429, 'RATE_LIMITED', `At most ${max} requests per minute. Try again in ${after}`),
});
