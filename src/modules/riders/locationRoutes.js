import { LIMITS, limit } from '../../lib/rateLimit.js';
import { LAT, LNG, UUID } from '../../lib/schemas.js';
import { authenticate, requireRole, requireSelf } from '../auth/guards.js';
import { wakeWaiting } from '../dispatch/service.js';
import { forgetSilent, recordPing } from './location.js';

const CLEAN_EVERY_MS = 15_000;
const MAX_CAPACITY = 10; // riders.capacity allows no more

const schema = {
  tags: ['Riders'],
  summary: 'Report the position of this rider',
  security: [{ bearer: [] }],
  params: { type: 'object', properties: { id: UUID } },
  body: {
    type: 'object',
    properties: {
      lat: LAT, lng: LNG, latitude: LAT, longitude: LNG,
      ts: { description: 'Optional phone time, ISO 8601 or ms. Only used to ignore a ping that arrives late.' },
    },
    anyOf: [{ required: ['lat', 'lng'] }, { required: ['latitude', 'longitude'] }],
    examples: [{ lat: 12.975, lng: 80.225 }],
  },
  response: { 200: { type: 'object', properties: { ok: { type: 'boolean' } } } },
};

export function locationRoutes(app, deps) {
  const { redis } = deps;
  const self = [authenticate, requireRole('rider'), requireSelf('id')];

  app.post('/api/riders/:id/location', { onRequest: self, config: limit(LIMITS.location), schema }, async (req) => {
    const { lat = req.body.latitude, lng = req.body.longitude, ts } = req.body;
    const id = req.params.id.toLowerCase(); // Postgres ignores the case of a UUID, Redis keys do not
    const ping = await recordPing(redis.commands, { id, lat, lng, ts: typeof ts === 'number' ? ts : Date.parse(ts) });
    if (ping?.cameOnline) await wakeWaiting(deps, { lat, lng }, MAX_CAPACITY);
    return { ok: true };
  });

  const cleaner = setInterval(() => forgetSilent(redis.commands).catch((err) => app.log.warn({ err }, 'rider cleanup failed')), CLEAN_EVERY_MS);
  cleaner.unref();
  app.addHook('onClose', async () => clearInterval(cleaner));
}
