import { authenticate, requireRole } from '../auth/guards.js';
import { getMetrics } from './service.js';

const schema = {
  tags: ['Ops'],
  security: [{ bearer: [] }],
  summary: 'Counters and dispatch times. Admin only',
  description: '`dispatch` is the time from READY to the first offer, over the newest 20,000 order events. `online_riders` and `queue` are null while Redis is down. `server.cpu_s` is the CPU time used since the start.',
};

export function opsRoutes(app, deps) {
  app.get('/api/ops/metrics', { onRequest: [authenticate, requireRole('admin')], schema }, () => getMetrics(deps));
}
