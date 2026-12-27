import { Queue } from 'bullmq';

export const QUEUE = 'dispatch';
// The retries last longer than the sweeper's idle pause of 30 s. After that the sweeper repeats them.
export const RETRY_MS = [1000, 2000, 4000, 5000, 5000, 5000, 5000, 5000];
export const LAST_ATTEMPT = RETRY_MS.length;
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
  const add = async (jobs) => {
    if (jobs.length) await withTimeout(queue.addBulk(jobs)).catch(logError);
  };
  return {
    // Two jobs with the same order and tag at the same time become one.
    dispatch: (orderIds, { tag = 0, attempt = 0, delay = 0, priority } = {}) => add(orderIds.map((orderId) => ({
      name: 'dispatch', data: { orderId, attempt }, opts: { jobId: `dispatch-${orderId}-${tag}`, delay, priority },
    }))),
    expireLater: ({ id, order_id }, ttlSeconds) => add([{
      name: 'expire', data: { orderId: order_id, offerId: id }, opts: { jobId: `expire-${id}`, delay: ttlSeconds * 1000 + EXPIRY_MARGIN_MS },
    }]),
    expireNow: (offers) => add(offers.map(({ id, order_id }) => ({
      name: 'expire', data: { orderId: order_id, offerId: id }, opts: { jobId: `expire-${id}-now` },
    }))),
    counts: () => withTimeout(queue.getJobCounts('waiting', 'prioritized', 'active', 'delayed')),
    close: () => queue.close(),
  };
}
