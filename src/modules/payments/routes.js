import { unauthenticated } from '../../lib/errors.js';
import { UUID } from '../../lib/schemas.js';
import { receiveEvent } from './service.js';
import { verify } from './signature.js';

const REFUSALS = {
  BAD_SIGNATURE: 'The X-Signature header is missing or wrong',
  STALE_SIGNATURE: 'The signature is more than 300 seconds away from our clock',
};

const PAID = 'payment.succeeded';
const schema = {
  tags: ['Payments'],
  summary: 'Signed event from the payment provider',
  description: 'Header `X-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>`. Types other than `payment.succeeded` are ignored.',
  body: {
    type: 'object',
    required: ['id', 'type'],
    properties: { id: { type: 'string', minLength: 1, maxLength: 200 }, type: { type: 'string' } },
    anyOf: [
      {
        required: ['data'],
        properties: {
          type: { type: 'string', enum: [PAID] },
          data: { type: 'object', required: ['order_id', 'amount'], properties: { order_id: UUID, amount: { type: 'number', description: 'Rupees' } } },
        },
      },
      { properties: { type: { not: { enum: [PAID] } } } },
    ],
    examples: [{ id: 'evt_1', type: PAID, data: { order_id: '3f0c9a52-6f0e-4a53-9a55-0d4a3c1f7b11', amount: 240 } }],
  },
};

export function paymentRoutes(app, deps) {
  // Before validation, so a forged event learns nothing about the body we expect.
  const checkSignature = async (req) => {
    const refusal = verify(req.headers['x-signature'], req.rawBody ?? '', deps.config.webhookSecret, Math.floor(Date.now() / 1000));
    if (refusal) throw unauthenticated(refusal, REFUSALS[refusal]);
  };

  app.post('/api/payments/webhook', { preValidation: checkSignature, schema }, async (req) => {
    const { duplicate } = await receiveEvent(deps, req.body);
    return { received: true, duplicate };
  });
}
