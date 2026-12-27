import { LAT, LNG, UUID } from '../../lib/schemas.js';
import { authenticate, requireRole, requireSelf } from '../auth/guards.js';
import { forgetSilent, recordLocation } from './location.js';

const CLEAN_EVERY_MS = 60_000;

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
  },
  response: { 200: { type: 'object', properties: { ok: { type: 'boolean' } } } },
};

export function locationRoutes(app, { redis }) {
  const self = [authenticate, requireRole('rider'), requireSelf('id')];

  app.post('/api/riders/:id/location', { onRequest: self, schema }, async (req) => {
    const { lat = req.body.latitude, lng = req.body.longitude, ts } = req.body;
    const id = req.params.id.toLowerCase(); // Postgres ignores the case of a UUID, Redis keys do not
    await recordLocation(redis.commands, [{ id, lat, lng, ts: typeof ts === 'number' ? ts : Date.parse(ts) }]);
    return { ok: true };
  });

  const cleaner = setInterval(() => forgetSilent(redis.commands).catch((err) => app.log.warn({ err }, 'rider cleanup failed')), CLEAN_EVERY_MS);
  cleaner.unref();
  app.addHook('onClose', async () => clearInterval(cleaner));
}
