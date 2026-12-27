import Fastify, { LogController } from 'fastify';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import { AppError, badRequest, notFound } from './lib/errors.js';
import { useRateLimit } from './lib/rateLimit.js';
import { useJwt } from './modules/auth/guards.js';
import { authRoutes } from './modules/auth/routes.js';
import { demoRoutes } from './modules/demo/routes.js';
import { evalRoutes } from './modules/eval/routes.js';
import { opsRoutes } from './modules/ops/routes.js';
import { orderRoutes } from './modules/orders/routes.js';
import { paymentRoutes } from './modules/payments/routes.js';
import { locationRoutes } from './modules/riders/locationRoutes.js';
import { riderRoutes } from './modules/riders/routes.js';
import { createChat } from './modules/support/llm.js';
import { supportRoutes } from './modules/support/routes.js';
import { trackingRoutes } from './modules/tracking/routes.js';

const QUIET = new Set(['/healthz', '/api/riders/:id/location']);
const BAD_TEXT = new Set(['22021', '22P05', '22P02']); // Postgres cannot store U+0000, or half of a surrogate pair
const safeUrl = (url) => url.replace(/([?&]token=)[^&]*/gi, '$1[redacted]');

function toAppError(err) {
  if (err instanceof AppError) return err;
  if (err.validation) {
    const details = err.validation.map((v) => ({
      field: [...v.instancePath.split('/').slice(1), v.params.missingProperty ?? v.params.additionalProperty].filter(Boolean).join('.') || err.validationContext,
      message: v.message,
    }));
    return badRequest('VALIDATION_ERROR', err.message, details);
  }
  if (BAD_TEXT.has(err.code)) return badRequest('VALIDATION_ERROR', 'The text contains characters that cannot be stored');
  // Fastify's own refusals, such as a body that is too large or not JSON.
  if (err.statusCode >= 400 && err.statusCode < 500) return new AppError(err.statusCode, 'VALIDATION_ERROR', err.code === 'FST_ERR_BAD_URL' ? 'The URL is not valid' : err.message);
  return new AppError(500, 'INTERNAL', 'Something went wrong on our side');
}

function sendError(err, req, reply) {
  const { status, code, message, details } = toAppError(err);
  if (status === 500) req.log.error({ err }, 'unhandled error');
  return reply.code(status).send({ error: { code, message, details, request_id: req.id } });
}

function useJsonParser(app) {
  const parse = app.getDefaultJsonParser('error', 'error');
  app.decorateRequest('rawBody', null);
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (req, buffer, done) => {
    req.rawBody = buffer; // webhook signatures cover the exact bytes
    if (buffer.length === 0) return done(null, undefined);
    parse(req, buffer.toString('utf8'), (err, body) => (err ? done(badRequest('INVALID_JSON', 'The body is not valid JSON')) : done(null, body)));
  });
}

function logRequests(app) {
  app.addHook('onResponse', async (req, reply) => {
    if (QUIET.has(req.routeOptions.url)) return;
    req.log.info({ method: req.method, url: safeUrl(req.url), status: reply.statusCode, ms: Math.round(reply.elapsedTime) }, 'request');
  });
}

async function useDocs(app) {
  await app.register(swagger, {
    openapi: {
      openapi: '3.0.3',
      info: { title: 'Tomato Live', description: 'Assigns ready food orders to the nearest rider and streams the delivery.', version: '1.0.0' },
      components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } } },
    },
  });
  await app.register(swaggerUi, { routePrefix: '/docs' });
}

function systemRoutes(app, { config, db, redis }) {
  app.get('/healthz', { schema: { tags: ['System'], summary: 'The process is up' } }, async () => ({ ok: true, commit: config.commit }));
  app.get('/readyz', { schema: { tags: ['System'], summary: 'Postgres and Redis answer' } }, async () => {
    const checks = await Promise.allSettled([db.query('SELECT 1'), redis.commands.ping()]);
    const down = ['postgres', 'redis'].filter((_, i) => checks[i].status === 'rejected');
    if (down.length) throw new AppError(503, 'NOT_READY', `Not answering: ${down.join(', ')}`);
    return { ok: true };
  });
}

export async function buildApp(deps) {
  const app = Fastify({
    logger: { level: deps.config.logLevel },
    logController: new LogController({ disableRequestLogging: true }), // logRequests writes one line instead of two
    // Defaults would drop unknown fields and turn "5" into 5 without telling the client.
    ajv: { customOptions: { removeAdditional: false, coerceTypes: false } },
    keepAliveTimeout: 120_000, // Render's proxy reuses a connection for up to 75 s. If we close it first, a request can fail with 502
    frameworkErrors: sendError,
  });
  app.setErrorHandler(sendError);
  app.setNotFoundHandler((req, reply) => sendError(notFound('NOT_FOUND', `No route ${req.method} ${req.url.split('?')[0]}`), req, reply));
  useJsonParser(app);
  logRequests(app);
  await useDocs(app);
  await useJwt(app, deps.config);
  await useRateLimit(app, deps);
  systemRoutes(app, deps);
  authRoutes(app, deps);
  evalRoutes(app, deps);
  orderRoutes(app, deps);
  paymentRoutes(app, deps);
  riderRoutes(app, deps);
  locationRoutes(app, deps);
  trackingRoutes(app, deps);
  supportRoutes(app, { ...deps, chat: createChat(deps.config) });
  opsRoutes(app, deps);
  await demoRoutes(app, deps);
  return app;
}
