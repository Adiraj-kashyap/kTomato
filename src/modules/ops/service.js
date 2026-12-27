import { countOnline } from '../riders/location.js';
import { dispatchTimes, openOffers, ordersByStatus } from './repo.js';

// This page matters most while Redis is down, so its two numbers become null instead of failing the rest.
const orNull = (promise) => promise.catch((err) => {
  console.error('metrics:', err.code || err.message);
  return null;
});

export async function getMetrics({ db, redis, queue }) {
  const [orders, open_offers, dispatch, online_riders, queued] = await Promise.all([
    ordersByStatus(db), openOffers(db), dispatchTimes(db), orNull(countOnline(redis.commands)), orNull(queue.counts()),
  ]);
  // Two readings give the share of a core in between, which tells a slow host from slow code.
  const { user, system } = process.cpuUsage();
  const server = { uptime_s: process.uptime(), cpu_s: (user + system) / 1e6 };
  return { orders, open_offers, online_riders, queue: queued, dispatch, server };
}
