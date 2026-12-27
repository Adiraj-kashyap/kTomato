import { createHmac, randomUUID } from 'node:crypto';

export function sign(rawBody, secret, seconds) {
  return `t=${seconds},v1=${createHmac('sha256', secret).update(`${seconds}.${rawBody}`).digest('hex')}`;
}

// The mock payment provider. The caller brings post({ raw, headers }), so it keeps its own retries and transport.
export function payOrder(post, secret, order) {
  const raw = JSON.stringify({ id: `evt_${randomUUID()}`, type: 'payment.succeeded', data: { order_id: order.id, amount: order.total } });
  return post({ raw, headers: { 'X-Signature': sign(raw, secret, Math.floor(Date.now() / 1000)) } });
}
