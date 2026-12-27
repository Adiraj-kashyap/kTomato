import { LIMITS, limit } from '../../lib/rateLimit.js';
import { UUID } from '../../lib/schemas.js';
import { authenticate } from '../auth/guards.js';
import { ask } from './service.js';

const schema = {
  tags: ['Support'],
  security: [{ bearer: [] }],
  summary: 'Ask about an order',
  description: 'Without `order_id` the answer is about your only active order. `status` comes from the database, never from the model. `source` is `template` when the model was not used or its text did not match the facts.',
  body: {
    type: 'object',
    required: ['question'],
    properties: { question: { type: 'string', maxLength: 1000, pattern: '\\S' }, order_id: UUID },
    examples: [{ question: 'Where is my order?' }],
  },
};

async function normalise({ body }) {
  if (body === null || typeof body !== 'object') return;
  body.question ??= body.message ?? body.query;
  body.order_id ??= body.orderId;
  for (const field of ['question', 'order_id']) if (body[field] == null) delete body[field]; // null means not given
}

export function supportRoutes(app, deps) {
  app.post('/api/support/ask', { onRequest: authenticate, preValidation: normalise, config: limit(LIMITS.support), schema },
    (req) => ask(deps, { id: req.user.sub, role: req.user.role }, req.body));
}
