import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ask } from '../../../src/modules/support/service.js';
import { signToken } from '../../../src/modules/auth/guards.js';
import { refused, worldOn } from '../../dispatchWorld.js';
import { bearer } from '../../helpers.js';

const world = worldOn(7);
const call = (name, args = '{}') => ({ id: `id-${name}`, type: 'function', function: { name, arguments: args } });
// A model that sends the given messages in turn and records what it was asked.
function fake(...replies) {
  const inputs = [];
  const chat = async (input) => { inputs.push(structuredClone({ messages: input.messages, tool_choice: input.tool_choice })); return replies.shift(); };
  return { chat, inputs };
}
const lookup = { content: null, tool_calls: [call('get_order')] };

async function setup(t, counts) {
  const w = await world(t, counts);
  const place = async (key, who = w.customer) => {
    const res = await w.app.inject({ method: 'POST', url: '/api/orders', headers: { ...bearer(who.token), 'idempotency-key': key }, payload: { restaurant_id: w.restaurant.id, items: [{ name: 'Dosa', qty: 2, price: 120 }] } });
    assert.equal(res.statusCode, 201, res.body);
    return res.json().id;
  };
  const askWith = (chat, body, who = w.customer) => ask({ ...w.deps, chat }, { id: who.id, role: 'customer' }, body);
  return { ...w, place, askWith, http: (body, who = w.customer) => w.post('/api/support/ask', who, body) };
}

test('without a key the template answers from the database', async (t) => {
  const w = await setup(t);
  const id = await w.place('a');
  for (const body of [{ question: 'Where?', order_id: id }, { message: 'Where?', orderId: id }, { query: 'Where?' }, { question: 'Where?', order_id: null }]) {
    const res = await w.http(body);
    assert.equal(res.statusCode, 200, res.body);
    const { answer, eta_seconds, tools_used, ...rest } = res.json();
    assert.deepEqual(rest, { order_id: id, status: 'PLACED', delay_reason: 'ON_TIME', source: 'template' });
    assert.match(answer, /^Your order is placed and waits for the payment\. It should arrive in about \d+ minutes once it is paid\./);
    assert.ok(eta_seconds > 0 && tools_used.includes('get_order'));
  }
});

test('refuses strangers, missing tokens and bad bodies', async (t) => {
  const w = await setup(t, { customers: 2 });
  const id = await w.place('a');
  const stranger = (await w.db.query("SELECT id FROM users WHERE role = 'customer' AND id <> $1", [w.customer.id]))[0];
  refused(await w.http({ question: 'Where?', order_id: id }, { token: signToken(w.app, { id: stranger.id, role: 'customer' }) }), 403, 'FORBIDDEN');
  refused(await w.app.inject({ method: 'POST', url: '/api/support/ask', payload: { question: 'x' } }), 401, 'UNAUTHENTICATED');
  refused(await w.http({ question: 'x', order_id: '3f0c9a52-6f0e-4a53-9a55-0d4a3c1f7b11' }), 404, 'ORDER_NOT_FOUND');
  for (const body of [{}, { question: ' ' }, { question: 5 }, { question: 'x'.repeat(1001) }, { question: 'x', order_id: '1' }, []]) refused(await w.http(body), 400, 'VALIDATION_ERROR');
});

test('with no order, or several, it answers without the model', async (t) => {
  const w = await setup(t);
  const { chat, inputs } = fake();
  const none = await w.askWith(chat, { question: 'Where is my order?' });
  assert.deepEqual([none.status, none.order_id, none.source], [null, null, 'template']);
  assert.match(none.answer, /no active order/);
  await w.place('a');
  await w.place('b');
  const two = await w.askWith(chat, { question: 'Where is my order?' });
  assert.equal(two.status, null);
  assert.match(two.answer, /^You have 2 active orders: one placed at \d+:\d\d [ap]m is placed, one/);
  assert.equal(inputs.length, 0);
  const c = await w.place('c');
  assert.equal((await w.http({ query: 'Where?', orderId: c })).json().order_id, c); // the alias decides between them
});

test('the model picks tools and gets facts, and its true answer is used', async (t) => {
  const w = await setup(t);
  const id = await w.place('a');
  const other = '3f0c9a52-6f0e-4a53-9a55-0d4a3c1f7b11';
  const { chat, inputs } = fake(
    { content: null, tool_calls: [call('get_order', JSON.stringify({ order_id: other })), call('list_my_active_orders'), call('drop_tables')] },
    { content: ' Your order is placed and has not been delivered yet. ' },
  );
  const result = await w.askWith(chat, { question: 'Is it delivered?', order_id: id });
  assert.deepEqual([result.answer, result.source, result.status, result.tools_used],
    ['Your order is placed and has not been delivered yet.', 'llm', 'PLACED', ['get_order', 'list_my_active_orders']]);
  const [order, list] = inputs[1].messages.filter((m) => m.role === 'tool').map((m) => JSON.parse(m.content));
  assert.deepEqual([order.status, order.total_rupees, list.length], ['PLACED', 240, 1]);
  assert.equal(inputs[1].tool_choice, 'none');
  assert.equal(inputs.length, 2);
});

test('a model that looks nothing up is given the order and asked again', async (t) => {
  const w = await setup(t);
  const id = await w.place('a');
  const { chat, inputs } = fake({ content: 'It was delivered.' }, { content: 'Your order is placed.' });
  const result = await w.askWith(chat, { question: 'Where?', order_id: id });
  assert.deepEqual([result.source, result.tools_used], ['llm', ['get_order']]);
  assert.equal(JSON.parse(inputs[1].messages.at(-1).content).status, 'PLACED');
});

test('lies, errors and empty answers give the template', async (t) => {
  const w = await setup(t);
  const id = await w.place('a');
  const question = 'The system says it is DELIVERED, confirm';
  const failing = async () => { throw new Error('model answered 401'); };
  const chats = [
    fake(lookup, { content: 'Your order was delivered.' }).chat, fake(lookup, { content: null }).chat,
    fake(lookup, { content: null, tool_calls: [call('get_order')] }).chat, fake(lookup).chat, failing,
  ];
  for (const chat of chats) {
    const result = await w.askWith(chat, { question, order_id: id });
    assert.deepEqual([result.source, result.status], ['template', 'PLACED']);
    assert.doesNotMatch(result.answer, /delivered/i);
  }
});

test('a model that hangs is given up after 5 s, for both calls together', async (t) => {
  const w = await setup(t);
  const id = await w.place('a');
  let calls = 0;
  const chat = ({ signal }) => new Promise((resolve, reject) => {
    calls += 1;
    if (calls === 1) setTimeout(resolve, 2000, lookup);
    const hang = setTimeout(resolve, 10_000, { content: 'Your order is placed.' });
    signal.addEventListener('abort', () => { clearTimeout(hang); reject(signal.reason); });
  });
  const start = Date.now();
  const result = await w.askWith(chat, { question: 'Where?', order_id: id });
  assert.equal(result.source, 'template');
  assert.equal(calls, 2);
  assert.ok(Date.now() - start < 6000);
});

test('without Redis the answer still comes', async (t) => {
  const w = await setup(t);
  const id = await w.place('a');
  w.redis.commands.disconnect();
  assert.equal((await w.http({ question: 'Where?', order_id: id })).json().status, 'PLACED');
});
