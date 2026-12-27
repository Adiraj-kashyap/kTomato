import { UUID } from '../../lib/schemas.js';
import { authenticate } from '../auth/guards.js';
import { getOrder } from '../orders/service.js';
import { createGateway } from './gateway.js';
import { livePositions, toMessage } from './state.js';

const HEADERS = {
  'content-type': 'text/event-stream; charset=utf-8',
  'cache-control': 'no-cache, no-transform',
  'x-accel-buffering': 'no', // a proxy that collects output would delay every message
  connection: 'keep-alive',
};

const schema = {
  tags: ['Tracking'],
  summary: 'Live status, rider position and ETA, as server-sent events',
  security: [{ bearer: [] }],
  params: { type: 'object', properties: { id: UUID } },
  querystring: { type: 'object', properties: { token: { type: 'string', description: 'For browsers: EventSource cannot send headers' } } },
};

async function tokenFromQuery(req) {
  const { token } = req.query;
  if (!req.headers.authorization && typeof token === 'string') req.headers.authorization = `Bearer ${token}`;
}

export function trackingRoutes(app, deps) {
  const gateway = createGateway(deps);
  app.decorate('gateway', gateway);
  app.addHook('preClose', async () => gateway.close()); // open streams would keep the server from closing

  // No HEAD route: it would hold a stream open that never sends anything.
  app.get('/api/orders/:id/track', { onRequest: [tokenFromQuery, authenticate], schema, exposeHeadRoute: false }, async (req, reply) => {
    const id = req.params.id.toLowerCase();
    // Subscribe first, then read. The other way round, a change in between would be lost.
    const viewer = gateway.join(id, reply.raw);
    await viewer.ready;
    const order = await getOrder(deps, { id: req.user.sub, role: req.user.role }, id);
    const positions = await livePositions(deps.redis.commands, [order]);
    reply.hijack();
    if (viewer.closed) return;
    reply.raw.writeHead(200, HEADERS);
    gateway.open(viewer, toMessage('snapshot', order, positions.get(id)), order);
  });
}
