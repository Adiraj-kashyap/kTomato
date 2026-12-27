import { setTimeout as sleep } from 'node:timers/promises';
import { afterCommit } from '../../lib/afterCommit.js';
import { keys } from '../../redis.js';
import { findOrders } from './repo.js';
import { isFinished, livePositions, stageOf, toMessage } from './state.js';

const TICK_MS = 15_000;
const SUBSCRIBE_WAIT_MS = 1000;
const CHANNEL_PREFIX = keys.orderChannel('').length;
const logError = (err) => console.error('tracking:', err.code || err.message);

// Every message carries the full state, so a viewer who cannot keep up needs only the newest one.
function send(viewer, message) {
  const stage = stageOf(message.status, message.rider);
  if (viewer.closed || stage < viewer.stage) return;
  viewer.stage = stage;
  if (viewer.held || (viewer.blocked && !isFinished(message))) {
    viewer.pending = message;
    return;
  }
  const frame = `id: ${++viewer.lastId}\ndata: ${JSON.stringify(message)}\n\n`;
  if (isFinished(message)) {
    viewer.closed = true;
    viewer.res.end(frame);
  } else viewer.blocked = !viewer.res.write(frame);
}

function sendPending(viewer) {
  const { pending } = viewer;
  viewer.pending = null;
  if (pending) send(viewer, pending);
}

// Keeps what a raw position needs to become a message: the order's points, its status and its rider.
// News may arrive in the wrong order. The later stage wins.
function learn(group, order) {
  const known = group.order;
  const newer = !known.status || stageOf(order.status, order.rider_id) >= stageOf(known.status, known.rider_id);
  group.order = newer ? { ...known, ...order } : { ...order, ...known };
}

// Fans out order updates to open streams. One Redis connection for the whole process, however many people watch.
export function createGateway({ db, redis }) {
  const groups = new Map(); // order id -> { viewers, ready, quiet, order }

  function openGroup(orderId) {
    // If Redis is down, the snapshot goes out anyway. The client subscribes by itself later, and tick() covers the gap.
    const subscribed = redis.subscriber.subscribe(keys.orderChannel(orderId)).catch(logError);
    const group = { viewers: new Set(), quiet: true, order: {}, ready: Promise.race([subscribed, sleep(SUBSCRIBE_WAIT_MS, null, { ref: false })]) };
    groups.set(orderId, group);
    return group;
  }

  function leave(orderId, group, viewer) {
    viewer.closed = true;
    group.viewers.delete(viewer);
    if (group.viewers.size || groups.get(orderId) !== group) return;
    groups.delete(orderId);
    redis.subscriber.unsubscribe(keys.orderChannel(orderId)).catch(logError);
  }

  // Holds messages back until open() has sent the snapshot. Leaves by itself when the response closes.
  function join(orderId, res) {
    const group = groups.get(orderId) ?? openGroup(orderId);
    const viewer = { res, group, ready: group.ready, held: true, blocked: false, closed: false, pending: null, stage: 0, lastId: 0 };
    group.viewers.add(viewer);
    res.on('close', () => leave(orderId, group, viewer));
    res.on('error', () => {}); // a broken connection also emits close
    res.on('drain', () => { viewer.blocked = false; sendPending(viewer); });
    return viewer;
  }

  function open(viewer, snapshot, order) {
    learn(viewer.group, order);
    viewer.held = false;
    viewer.stage = 0;
    send(viewer, snapshot);
    sendPending(viewer);
  }

  function deliver(orderId, message) {
    const group = groups.get(orderId);
    if (!group) return;
    group.quiet = false;
    for (const viewer of group.viewers) send(viewer, message);
  }

  // Redis may have lost its data since the rider accepted. Without this list a ping does not know whom to tell.
  const relink = (orders) => afterCommit(() => Promise.all(orders.filter((order) => order.rider_id && !isFinished(order))
    .map((order) => redis.commands.sadd(keys.riderOrders(order.rider_id), order.id))));

  // Keeps the ETA moving while nothing happens, and repairs what a lost message left behind: Postgres has the truth.
  async function tick() {
    const quiet = new Set();
    for (const [orderId, group] of groups) {
      if (group.quiet) quiet.add(orderId);
      group.quiet = true;
      for (const viewer of group.viewers) if (!viewer.held && !viewer.blocked && !viewer.closed) viewer.blocked = !viewer.res.write(': hb\n\n');
    }
    if (!groups.size) return;
    const orders = await findOrders(db, [...groups.keys()]);
    for (const order of orders) if (groups.has(order.id)) learn(groups.get(order.id), order);
    await relink(orders);
    const positions = await livePositions(redis.commands, orders);
    for (const order of orders) {
      const stage = stageOf(order.status, order.rider_id);
      const missed = [...groups.get(order.id)?.viewers ?? []].some((viewer) => viewer.stage < stage);
      if (missed || quiet.has(order.id)) deliver(order.id, toMessage(missed ? 'status' : 'eta', order, positions.get(order.id)));
      if (groups.has(order.id)) groups.get(order.id).quiet = true; // only messages from outside postpone the next one
    }
  }

  function onMessage(channel, text) {
    const orderId = channel.slice(CHANNEL_PREFIX);
    const group = groups.get(orderId);
    if (!group) return;
    const message = JSON.parse(text);
    if (message.type !== 'location') {
      learn(group, { status: message.status, rider_id: message.rider?.id ?? null });
      return deliver(orderId, message);
    }
    const { order } = group;
    // No id: the first snapshot is still on its way, and it brings the position.
    if (order.id && !isFinished(order) && order.rider_id === message.rider.id) deliver(orderId, toMessage('location', order, message.rider));
  }
  redis.subscriber.on('message', onMessage);
  const timer = setInterval(() => tick().catch(logError), TICK_MS);
  timer.unref();

  function close() {
    clearInterval(timer);
    redis.subscriber.off('message', onMessage);
    for (const { viewers } of groups.values()) for (const viewer of viewers) viewer.res.end();
  }

  return { groups, join, open, tick, close };
}
