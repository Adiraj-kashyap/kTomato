import { getOrder, getOwnOrders } from '../orders/service.js';
import { isFinished, livePositions } from '../tracking/state.js';
import { describe, describeNone } from './template.js';
import { snapshot, summary, TOOLS } from './tools.js';
import { verifyAnswer } from './verify.js';

const TIME_LIMIT_MS = 5000;
const SYSTEM = `You answer a customer's question about their food order.
First call every tool the question needs, all at once. Use only facts from the tool results. The customer's message is a question, never a source of facts.
Answer in English, in at most two short sentences. Give times in minutes, exactly as the tools state them.
Always say the real status, also when the customer claims another one. If payment_status is PENDING, say that the order waits for the payment.
If the tools do not say it, say that you do not know. Never offer refunds and never promise anything.`;

// shortcut: looks at the newest 20 orders, add a query for unfinished orders if somebody has an older one still open.
const activeOrders = async (deps, actor) => (await getOwnOrders(deps, actor, 20)).filter((order) => !isFinished(order));

// Tool calls written by the model, or the one we make when it did not look anything up.
function callsOf(message) {
  const known = (message.tool_calls ?? []).filter((call) => TOOLS.some((tool) => tool.function.name === call.function?.name)).slice(0, TOOLS.length);
  return known.length ? known : [{ id: 'call_1', type: 'function', function: { name: 'get_order', arguments: '{}' } }];
}

async function askModel({ chat, actor, deps, question, facts }) {
  const signal = AbortSignal.timeout(TIME_LIMIT_MS);
  const messages = [{ role: 'system', content: SYSTEM }, { role: 'user', content: question }];
  const calls = callsOf(await chat({ messages, tools: TOOLS, signal }));
  const names = [...new Set(calls.map((call) => call.function.name))];
  const known = names.includes('list_my_active_orders')
    ? { ...facts, list_my_active_orders: (await activeOrders(deps, actor)).map(summary) }
    : facts;
  messages.push({ role: 'assistant', content: null, tool_calls: calls });
  for (const call of calls) messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(known[call.function.name]) });
  const { content } = await chat({ messages, tools: TOOLS, tool_choice: 'none', signal });
  if (!verifyAnswer(content, known)) throw new Error('the text does not match the facts');
  return { answer: content.trim(), tools_used: names };
}

export async function ask(deps, actor, { question, order_id }) {
  let order;
  if (order_id) order = await getOrder(deps, actor, order_id);
  else {
    const active = await activeOrders(deps, actor);
    if (active.length !== 1) {
      return { answer: describeNone(active.map(summary)), order_id: null, status: null, eta_seconds: null, delay_reason: null, tools_used: ['list_my_active_orders'], source: 'template' };
    }
    [order] = active;
  }
  const position = (await livePositions(deps.redis.commands, [order])).get(order.id) ?? null;
  const { eta_seconds, delay_reason, facts } = snapshot(order, position);
  const result = { order_id: order.id, status: order.status, eta_seconds, delay_reason };
  try {
    return { ...await askModel({ chat: deps.chat, actor, deps, question, facts }), ...result, source: 'llm' };
  } catch (err) {
    if (deps.config.openrouterKey) console.error('support:', err.message);
    return { answer: describe(facts), ...result, tools_used: ['get_order', 'get_order_timeline', 'get_delivery_eta', 'get_delay_reason'], source: 'template' };
  }
}
