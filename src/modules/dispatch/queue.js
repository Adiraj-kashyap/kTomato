import { Queue } from 'bullmq';

export const QUEUE = 'dispatch';
const ADD_TIMEOUT_MS = 2000;
const EXPIRY_MARGIN_MS = 50;

const logError = (err) => console.error('dispatch queue:', err.code || err.message);

// BullMQ waits for ever while Redis is down, which would hang the request that adds the job.
function withTimeout(promise) {
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timed out')), ADD_TIMEOUT_MS); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// Adding never throws: the job is only a hint, and the sweeper finds the work again in Postgres.
export function createDispatchQueue({ commands }) {
  const queue = new Queue(QUEUE, {
    connection: commands,
    // An id that is still stored is ignored, so a kept failure would block that order's next job.
    defaultJobOptions: { removeOnComplete: true, removeOnFail: true },
  });
  queue.on('error', logError);
  const timers = new Map();
  const add = async (jobs) => {
    if (jobs.length) await withTimeout(queue.addBulk(jobs)).catch(logError);
  };
  const expireNow = (offers) => add(offers.map(({ id, order_id }) => ({
    name: 'expire', data: { orderId: order_id, offerId: id }, opts: { jobId: `expire-${id}-now` },
  })));
  return {
    // Two jobs with the same order and tag at the same time become one.
    dispatch: (orderIds, { tag = 0, attempt = 0, delay = 0, priority } = {}) => add(orderIds.map((orderId) => ({
      name: 'dispatch', data: { orderId, attempt }, opts: { jobId: `dispatch-${orderId}-${tag}`, delay, priority },
    }))),
    // A timer and not a delayed job, because nearly every offer is answered in time. After a crash the sweeper finds the offer.
    expireLater(offer, ttlSeconds) {
      timers.set(offer.id, setTimeout(() => {
        timers.delete(offer.id);
        expireNow([offer]);
      }, ttlSeconds * 1000 + EXPIRY_MARGIN_MS));
    },
    answered(offerId) {
      clearTimeout(timers.get(offerId));
      timers.delete(offerId);
    },
    expireNow,
    counts: () => withTimeout(queue.getJobCounts('waiting', 'prioritized', 'active', 'delayed')),
    close: () => {
      for (const timer of timers.values()) clearTimeout(timer);
      return queue.close();
    },
  };
}
