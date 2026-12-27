import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { verify } from '../../../src/modules/payments/signature.js';

// Vector made with OpenSSL, not with the code under test:
// printf '1700000000.{"id":"evt_1","amount":240}' | openssl dgst -sha256 -hmac 'test-secret'
const SECRET = 'test-secret';
const T = 1700000000;
const BODY = Buffer.from('{"id":"evt_1","amount":240}');
const MAC = 'cf7d53aae7f305b62bea701c934979ea0c2eeb1a22357dbbd0a1567acc3ba76d';
const HEADER = `t=${T},v1=${MAC}`;

test('accepts the known vector', () => assert.equal(verify(HEADER, BODY, SECRET, T), null));

test('rejects a tampered body, time, signature or secret', () => {
  assert.equal(verify(HEADER, Buffer.from('{"id":"evt_1","amount":241}'), SECRET, T), 'BAD_SIGNATURE');
  assert.equal(verify(HEADER, Buffer.from('{"id":"evt_1", "amount":240}'), SECRET, T), 'BAD_SIGNATURE');
  assert.equal(verify(`t=${T + 1},v1=${MAC}`, BODY, SECRET, T), 'BAD_SIGNATURE');
  assert.equal(verify(`t=${T},v1=d${MAC.slice(1)}`, BODY, SECRET, T), 'BAD_SIGNATURE');
  assert.equal(verify(HEADER, BODY, 'other-secret', T), 'BAD_SIGNATURE');
});

test('rejects every malformed header without throwing', () => {
  const bad = [undefined, null, '', 'x', [HEADER], `t=abc,v1=${MAC}`, `t=,v1=${MAC}`, `t=-1,v1=${MAC}`,
    `t=1.5,v1=${MAC}`, `t=${T},v1=`, `t=${T},v1=${MAC.slice(1)}`, `t=${T},v1=${MAC}0`,
    `t=${T},v1=z${MAC.slice(1)}`, `v1=${MAC},t=${T}`, ` ${HEADER}`, `${HEADER}\n`, `${HEADER},v1=${MAC}`];
  for (const header of bad) assert.equal(verify(header, BODY, SECRET, T), 'BAD_SIGNATURE', String(header));
});

test('allows 300 s either way and no more', () => {
  for (const skew of [-300, 300]) assert.equal(verify(HEADER, BODY, SECRET, T + skew), null);
  for (const skew of [-301, 301]) assert.equal(verify(HEADER, BODY, SECRET, T + skew), 'STALE_SIGNATURE');
});

test('a forged stale event is reported as forged', () =>
  assert.equal(verify(HEADER, BODY, 'other-secret', T + 9999), 'BAD_SIGNATURE'));

test('signs raw bytes, not decoded text', () => {
  const body = Buffer.from([0xff, 0xfe, 0x00]);
  const mac = createHmac('sha256', SECRET).update(Buffer.concat([Buffer.from(`${T}.`), body])).digest('hex');
  assert.equal(verify(`t=${T},v1=${mac}`, body, SECRET, T), null);
});
