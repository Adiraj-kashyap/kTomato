import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import fastifyStatic from '@fastify/static';
import { AppError, forbidden } from '../../lib/errors.js';
import { UUID } from '../../lib/schemas.js';
import { authenticate, requireRole } from '../auth/guards.js';
import { getOrder } from '../orders/service.js';
import { payOrder } from '../payments/provider.js';

const PUBLIC = fileURLToPath(new URL('../../../public', import.meta.url));

// The browser must not know the webhook secret, so the server plays the payment provider for test orders.
function payRoute(app, deps) {
  const schema = {
    tags: ['Test hook'],
    summary: 'Pay a test order, as the payment provider would',
    security: [{ bearer: [] }],
    body: { type: 'object', required: ['order_id'], properties: { order_id: UUID }, examples: [{ order_id: '3f0c9a52-6f0e-4a53-9a55-0d4a3c1f7b11' }] },
  };
  app.post('/api/demo/pay', { onRequest: [authenticate, requireRole('customer')], schema }, async (req) => {
    const order = await getOrder(deps, { id: req.user.sub, role: req.user.role }, req.body.order_id.toLowerCase());
    if (!order.eval_batch) throw forbidden('Only orders of test-hook actors can be paid here');
    // Through the real webhook, so the demo shows the same path as a real payment.
    const res = await payOrder(({ raw, headers }) => app.inject({
      method: 'POST', url: '/api/payments/webhook', headers: { 'content-type': 'application/json', ...headers }, payload: raw,
    }), deps.config.webhookSecret, { id: order.id, total: order.total_paise / 100 });
    if (res.statusCode !== 200) throw new AppError(502, 'PAYMENT_FAILED', 'The test payment was refused');
    return res.json();
  });
}

export async function demoRoutes(app, deps) {
  if (deps.config.evalEnabled) payRoute(app, deps);
  if (!existsSync(PUBLIC)) return; // not built, for example in tests
  await app.register(fastifyStatic, {
    root: PUBLIC,
    wildcard: false, // one route per file, so an unknown path still gets the JSON 404
    preCompressed: true,
    cacheControl: false,
    // Vite puts a content hash in every name under assets/.
    setHeaders: (reply, path) => reply.header('cache-control', /[\\/]assets[\\/]/.test(path) ? 'public, max-age=31536000, immutable' : 'no-cache'),
  });
}
