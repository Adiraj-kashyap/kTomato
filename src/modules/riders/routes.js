import { UUID } from '../../lib/schemas.js';
import { authenticate, requireRole, requireSelf } from '../auth/guards.js';
import { accept, decline } from '../dispatch/service.js';
import { mayHaveOffer } from './offerHint.js';
import { openOffers } from './repo.js';

const params = { type: 'object', properties: { id: UUID } };
const offerParams = { type: 'object', properties: { id: UUID, offerId: UUID } };
const security = [{ bearer: [] }];

export function riderRoutes(app, deps) {
  const self = [authenticate, requireRole('rider'), requireSelf('id')];

  app.get('/api/riders/:id/offers', { onRequest: self, schema: { tags: ['Riders'], summary: 'Open offers for this rider', security, params } },
    async (req) => {
      const id = req.params.id.toLowerCase();
      return { offers: await mayHaveOffer(deps.db, id) ? await openOffers(deps.db, id) : [] };
    });

  const answer = (path, summary, handle) =>
    app.post(`/api/riders/:id/offers/:offerId/${path}`, { onRequest: self, schema: { tags: ['Riders'], summary, security, params: offerParams } },
      async (req) => handle(deps, req.params.id.toLowerCase(), req.params.offerId.toLowerCase()));
  answer('accept', 'Take the order. Only the first accept succeeds', accept);
  answer('decline', 'Pass the order on to the next rider', decline);
}
