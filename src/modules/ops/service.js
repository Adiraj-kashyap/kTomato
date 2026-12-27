import { readSurge } from '../dispatch/surge.js';
import { countOnline } from '../riders/location.js';
import { delayReason } from '../support/delay.js';
import { livePositions } from '../tracking/state.js';
import { dispatchTimes, offerEvents, openOffers, ordersByStatus, recentOrders } from './repo.js';

// This page matters most while Redis is down, so the values from there become null instead of failing the rest.
const orNull = (promise) => promise.catch((err) => {
  console.error('metrics:', err.code || err.message);
  return null;
});

export async function getMetrics({ db, redis, queue }) {
  const [orders, open_offers, dispatch, online_riders, queued, surge] = await Promise.all([
    ordersByStatus(db), openOffers(db), dispatchTimes(db), orNull(countOnline(redis.commands)), orNull(queue.counts()), orNull(readSurge(redis.commands)),
  ]);
  // Two readings give the share of a core in between, which tells a slow host from slow code.
  const { user, system } = process.cpuUsage();
  const server = { uptime_s: process.uptime(), cpu_s: (user + system) / 1e6 };
  return { orders, open_offers, online_riders, queue: queued, dispatch, surge, server };
}

export async function getDelays({ db, redis }, now = Date.now()) {
  const rows = await recentOrders(db);
  const [events, positions] = await Promise.all([
    offerEvents(db, rows.filter((row) => row.ready_at).map((row) => row.id)), livePositions(redis.commands, rows),
  ]);
  const byOrder = Map.groupBy(events, (event) => event.order_id);
  const counts = {};
  const orders = rows.map((order) => {
    const position = positions.get(order.id);
    const { reason, ...delay } = delayReason({ order, events: byOrder.get(order.id) ?? [], rider: position && { lastSeenAt: position.seenAt }, now });
    counts[reason] = (counts[reason] ?? 0) + 1;
    return { order_id: order.id, status: order.status, delay_reason: reason, ...delay };
  });
  return { counts, orders: orders.filter((o) => o.delay_reason !== 'ON_TIME').sort((a, b) => b.late_by_seconds - a.late_by_seconds).slice(0, 200) };
}
