import { LAT, LNG } from '../../lib/schemas.js';
import { signToken } from '../auth/guards.js';
import { createActors } from './service.js';

const count = { type: 'integer', minimum: 0, maximum: 500, default: 0 };
const body = {
  type: 'object',
  required: ['near'],
  properties: {
    riders: count,
    restaurants: count,
    customers: count,
    near: { type: 'object', required: ['lat', 'lng'], properties: { lat: LAT, lng: LNG } },
    rider_capacity: { type: 'integer', minimum: 1, maximum: 10, default: 2 },
  },
};

export function evalRoutes(app, deps) {
  if (!deps.config.evalEnabled) return;
  app.post('/api/eval/actors', { schema: { tags: ['Test hook'], summary: 'Create ready-to-use actors with tokens', body } }, async (req) => {
    const { riders, restaurants, customers } = await createActors(deps, req.body);
    const withToken = (actor) => ({ id: actor.id, token: signToken(app, actor) });
    return {
      riders: riders.map((rider) => ({ ...withToken(rider), capacity: rider.capacity })),
      restaurants: restaurants.map(withToken),
      customers: customers.map(withToken),
    };
  });
}
