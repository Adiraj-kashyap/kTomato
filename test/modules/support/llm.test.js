import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { createChat } from '../../../src/modules/support/llm.js';

// A stand-in for OpenRouter. handler gets the parsed body and the response.
async function fakeRouter(t, handler) {
  const seen = [];
  const server = createServer(async (req, res) => {
    const chunks = await req.toArray();
    seen.push({ auth: req.headers.authorization, ...JSON.parse(Buffer.concat(chunks)) });
    handler(res);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { seen, url: `http://127.0.0.1:${server.address().port}` };
}
const config = { openrouterKey: 'k', openrouterModels: ['a/x', 'b/y'] };
const reply = (res, status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
const good = (res) => reply(res, 200, { choices: [{ message: { content: 'hi' } }] });

test('sends the models, the key and the tools, and returns the message', async (t) => {
  const { seen, url } = await fakeRouter(t, good);
  const message = await createChat(config, { url })({ messages: [], tools: ['t'], signal: AbortSignal.timeout(2000) });
  assert.equal(message.content, 'hi');
  const [{ auth, models, tools, signal }] = seen;
  assert.deepEqual({ auth, models, tools, signal }, { auth: 'Bearer k', models: ['a/x', 'b/y'], tools: ['t'], signal: undefined });
});

test('without a key it refuses at once', async () => {
  await assert.rejects(createChat({ openrouterKey: null })({}), /no model/);
});

test('a hanging model ends with the time limit', async (t) => {
  const { url } = await fakeRouter(t, () => {});
  const start = Date.now();
  await assert.rejects(createChat(config, { url })({ signal: AbortSignal.timeout(100) }), { name: 'TimeoutError' });
  assert.ok(Date.now() - start < 1000);
});

test('three failures stop the calls for 60 s, then one call is let through', async (t) => {
  let handler = (res) => reply(res, 429, {});
  let clock = 0;
  const { seen, url } = await fakeRouter(t, (res) => handler(res));
  const chat = createChat(config, { url, now: () => clock });
  for (let i = 0; i < 3; i += 1) await assert.rejects(chat({}), /429/);
  assert.equal(seen.length, 3, 'no retries');
  clock = 59_999;
  await assert.rejects(chat({}), /paused/);

  clock = 60_000;
  const probe = await Promise.allSettled([chat({}), chat({}), chat({})]);
  assert.deepEqual(probe.map((p) => p.reason.message), ['model answered 429', 'model is paused after failures', 'model is paused after failures']);

  clock = 120_000;
  handler = good;
  assert.equal((await chat({})).content, 'hi');
  handler = (res) => reply(res, 200, { error: 'odd' });
  await assert.rejects(chat({}), /no message/);
  await assert.rejects(chat({}), /no message/, 'one failure after a success does not pause');
});
