import { authenticate, requireRole, requireSelf } from '../auth/guards.js';
import { openOffers } from './repo.js';

const params = { type: 'object', properties: { id: { type: 'string', format: 'uuid' } } };
const security = [{ bearer: [] }];

export function riderRoutes(app, { db }) {
  const self = [authenticate, requireRole('rider'), requireSelf('id')];

  app.get('/api/riders/:id/offers', { onRequest: self, schema: { tags: ['Riders'], summary: 'Open offers for this rider', security, params } },
    async (req) => ({ offers: await openOffers(db, req.params.id) }));
}
