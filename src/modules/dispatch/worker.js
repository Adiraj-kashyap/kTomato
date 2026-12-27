import { Worker } from 'bullmq';
import { QUEUE } from './queue.js';
import { dispatchOrder, expireOffer } from './service.js';

const HANDLERS = { dispatch: dispatchOrder, expire: expireOffer };

export function startWorker(deps) {
  const worker = new Worker(QUEUE, (job) => HANDLERS[job.name](deps, job.data), { connection: deps.redis.queue, concurrency: 20 });
  worker.on('error', (err) => console.error('dispatch worker:', err.code || err.message));
  // No retry here: the sweeper finds the order or the offer again within seconds.
  worker.on('failed', (job, err) => console.error(`dispatch job ${job?.id}:`, err.code || err.message));
  return worker;
}
