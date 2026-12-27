import { badRequest } from '../../lib/errors.js';
import { LIMITS, limit } from '../../lib/rateLimit.js';
import { LAT, LNG, UUID } from '../../lib/schemas.js';
import { authenticate, requireRole } from '../auth/guards.js';
import { livePositions } from '../tracking/state.js';
import { normalise } from './body.js';
import { STATES } from './machine.js';
import { createOrder, getOrder, getOwnOrders, transition } from './service.js';
import { toOrderJson } from './view.js';

const tags = ['Orders'];
const security = [{ bearer: [] }];
const params = { type: 'object', properties: { id: UUID } };

const item = {
  type: 'object',
  required: ['qty'],
  anyOf: [{ required: ['name'] }, { required: ['menu_item_id'] }],
  properties: {
    name: { type: 'string', minLength: 1, maxLength: 200 },
    menu_item_id: { type: 'string', minLength: 1, maxLength: 200 },
    qty: { type: 'integer', minimum: 1, maximum: 100 },
    price: { type: 'number', minimum: 0.01, maximum: 100_000, description: 'Rupees. Only for restaurants made by the test hook' },
  },
};
const createSchema = {
  tags,
  security,
  summary: 'Place an order',
  headers: { type: 'object', required: ['idempotency-key'], properties: { 'idempotency-key': { type: 'string', minLength: 1, maxLength: 200 } } },
  body: {
    type: 'object',
    required: ['restaurant_id', 'items'],
    properties: {
      restaurant_id: UUID,
      items: { type: 'array', minItems: 1, maxItems: 50, items: item },
      drop: { type: 'object', required: ['lat', 'lng'], properties: { lat: LAT, lng: LNG } },
    },
    examples: [{ restaurant_id: '3f0c9a52-6f0e-4a53-9a55-0d4a3c1f7b11', items: [{ name: 'Dosa', qty: 2, price: 120 }], drop: { lat: 12.99, lng: 80.24 } }],
  },
};
const statusBody = {
  type: 'object',
  required: ['status'],
  properties: { status: { type: 'string', enum: STATES }, reason: { type: 'string', maxLength: 500 } },
  examples: [{ status: 'READY' }],
};
// Query values are text and the app does not convert types, so the range is a pattern.
const listQuery = { type: 'object', properties: { limit: { type: 'string', pattern: '^([1-9]|[1-4][0-9]|50)$', default: '20', description: '1 to 50' } } };

async function prepareCreate(req) {
  if (!req.headers['idempotency-key']) throw badRequest('IDEMPOTENCY_KEY_REQUIRED', 'Send an Idempotency-Key header');
  normalise(req.body);
}

const actorOf = (req) => ({ id: req.user.sub, role: req.user.role });

export function orderRoutes(app, deps) {
  const render = async (rows) => {
    const positions = await livePositions(deps.redis.commands, rows);
    return rows.map((row) => toOrderJson(row, positions.get(row.id)));
  };
  const renderOne = async (row) => (await render([row]))[0];

  app.post('/api/orders', { onRequest: [authenticate, requireRole('customer')], preValidation: prepareCreate, config: limit(LIMITS.createOrder), schema: createSchema }, async (req, reply) => {
    const { order, replayed } = await createOrder(deps, actorOf(req), req.headers['idempotency-key'], req.body);
    if (replayed) reply.header('Idempotency-Replayed', 'true');
    reply.code(201);
    return renderOne(order);
  });

  app.get('/api/orders', { onRequest: authenticate, schema: { tags, security, summary: 'Your own orders, newest first', querystring: listQuery } },
    async (req) => ({ orders: await render(await getOwnOrders(deps, actorOf(req), Number(req.query.limit))) }));

  app.get('/api/orders/:id', { onRequest: authenticate, schema: { tags, security, summary: 'One order', params } },
    async (req) => renderOne(await getOrder(deps, actorOf(req), req.params.id)));

  app.post('/api/orders/:id/status', { onRequest: authenticate, schema: { tags, security, summary: 'Move an order to its next status', params, body: statusBody } },
    async (req) => renderOne(await transition(deps, actorOf(req), { id: req.params.id, to: req.body.status, reason: req.body.reason })));
}
