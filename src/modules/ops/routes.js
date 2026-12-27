import { authenticate, requireRole } from '../auth/guards.js';
import { getDelays, getMetrics } from './service.js';

const schema = {
  tags: ['Ops'],
  security: [{ bearer: [] }],
  summary: 'Counters and dispatch times. Admin only',
  description: '`dispatch` is the time from READY to the first offer, over the newest 20,000 order events. `surge` compares waiting orders with free rider slots within 3 km of a restaurant, every 10 s, only where orders wait. `ratio` is null when no slot is free. `online_riders`, `queue` and `surge` are null while Redis is down. `server.cpu_s` is the CPU time used since the start.',
};

const delaysSchema = {
  tags: ['Ops'],
  security: [{ bearer: [] }],
  summary: 'Why orders are late. Admin only',
  description: 'Unfinished orders and those finished in the last 24 hours. `counts` covers all of them. `orders` has at most 200, the latest first, without those that are ON_TIME.',
};

export function opsRoutes(app, deps) {
  app.get('/api/ops/metrics', { onRequest: [authenticate, requireRole('admin')], schema }, () => getMetrics(deps));
  app.get('/api/ops/delays', { onRequest: [authenticate, requireRole('admin')], schema: delaysSchema }, () => getDelays(deps));
}
