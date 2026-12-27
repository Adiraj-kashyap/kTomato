import { createHmac, timingSafeEqual } from 'node:crypto';

const HEADER = /^t=(\d+),v1=([0-9a-fA-F]{64})$/;
const MAX_SKEW_SECONDS = 300;

export function verify(header, rawBody, secret, nowSeconds) {
  const match = typeof header === 'string' && HEADER.exec(header);
  if (!match) return 'BAD_SIGNATURE';
  const [, t, v1] = match;
  // The regex fixes v1 at 32 bytes, so timingSafeEqual cannot throw on a length mismatch.
  const expected = createHmac('sha256', secret).update(`${t}.`).update(rawBody).digest();
  if (!timingSafeEqual(expected, Buffer.from(v1, 'hex'))) return 'BAD_SIGNATURE';
  return Math.abs(nowSeconds - Number(t)) <= MAX_SKEW_SECONDS ? null : 'STALE_SIGNATURE';
}
