import { afterCommit } from '../../lib/afterCommit.js';
import { keys, run } from '../../redis.js';
import { findOrders } from './repo.js';
import { isFinished, livePositions, stageOf, toMessage } from './state.js';

const LIVE_TTL_S = 3600;

// Two changes of one order may arrive here in the wrong order. The later stage wins.
const REMEMBER = `
local stage = redis.call('HGET', KEYS[1], 'stage')
if stage and tonumber(stage) > tonumber(ARGV[1]) then return end
redis.call('HSET', KEYS[1], 'stage', ARGV[1], 'order', ARGV[2])
redis.call('EXPIRE', KEYS[1], ARGV[3])`;

// No kitchen times: once there is a rider, the ETA does not use them.
const liveCopy = ({ id, status, rider_id, pickup_lat, pickup_lng, drop_lat, drop_lng }) =>
  JSON.stringify({ id, status, rider_id, pickup_lat, pickup_lng, drop_lat, drop_lng });

// Keeps what a ping needs to know about an order, so that a ping does not ask Postgres.
export async function remember(redis, orders) {
  const pipeline = redis.pipeline();
  for (const order of orders.filter((o) => o.rider_id)) {
    pipeline.eval(REMEMBER, 1, keys.orderLive(order.id), stageOf(order.status, true), liveCopy(order), LIVE_TTL_S);
  }
  await run(pipeline);
}

async function recall({ db, redis }, ids) {
  const pipeline = redis.commands.pipeline();
  for (const id of ids) pipeline.hget(keys.orderLive(id), 'order');
  const copies = await run(pipeline);
  const missing = ids.filter((_, i) => !copies[i]);
  const found = missing.length ? await findOrders(db, missing) : [];
  await remember(redis.commands, found);
  return [...copies.filter(Boolean).map((copy) => JSON.parse(copy)), ...found];
}

// order is a row of the orders table, as it was committed.
export const publishOrder = ({ redis: { commands } }, order) => afterCommit(async () => {
  const positions = await livePositions(commands, [order]);
  await remember(commands, [order]);
  await commands.publish(keys.orderChannel(order.id), JSON.stringify(toMessage('status', order, positions.get(order.id))));
});

// rider is { id, lat, lng, speedKmh }, straight from the ping.
export const publishLocation = (deps, rider, orderIds) => afterCommit(async () => {
  if (!orderIds.length) return;
  const pipeline = deps.redis.commands.pipeline();
  for (const order of await recall(deps, orderIds)) {
    if (isFinished(order) || order.rider_id !== rider.id) continue;
    pipeline.publish(keys.orderChannel(order.id), JSON.stringify(toMessage('location', order, rider)));
  }
  await run(pipeline);
});
