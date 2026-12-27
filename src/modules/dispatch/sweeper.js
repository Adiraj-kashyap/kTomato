import { startLoop } from '../../lib/loop.js';
import { LAST_ATTEMPT } from './queue.js';
import { hasOpenOffers, lostOrders, overdueOffers } from './repo.js';

const BUSY_MS = 5000;
const IDLE_MS = 30_000;
const LIMIT = 100;
const BEHIND_FRESH = 2; // BullMQ runs jobs without a priority first, then the lowest number. Surge uses 1. Orders nobody can serve must not delay a new one.

// Finds work whose job was lost, for example in a crash between commit and enqueue. Returns true while work is open.
export async function sweep({ db, queue }) {
  const [overdue, waiting, open] = await Promise.all([overdueOffers(db, LIMIT), lostOrders(db, LIMIT), hasOpenOffers(db)]);
  await queue.expireNow(overdue);
  // The last attempt does not retry by itself, because the next sweep will.
  await queue.dispatch(waiting, { tag: 'sweep', attempt: LAST_ATTEMPT, priority: BEHIND_FRESH });
  return open || waiting.length > 0;
}

export const startSweeper = (deps) => startLoop('sweeper', async () => (await sweep(deps) ? BUSY_MS : IDLE_MS), BUSY_MS);
