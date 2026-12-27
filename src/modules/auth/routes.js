import { LAT, LNG } from '../../lib/schemas.js';
import { signToken } from './guards.js';
import { login, register } from './service.js';

const email = { type: 'string', format: 'email', maxLength: 254 };

const registerBody = {
  type: 'object',
  required: ['email', 'password', 'name', 'role'],
  properties: {
    email,
    password: { type: 'string', minLength: 8, maxLength: 200 },
    name: { type: 'string', minLength: 1, maxLength: 100 },
    role: { type: 'string', enum: ['customer', 'restaurant', 'rider'] },
    lat: LAT,
    lng: LNG,
  },
  dependencies: { lat: ['lng'], lng: ['lat'] },
  examples: [{ email: 'asha@example.com', password: 'Tomato@123', name: 'Asha', role: 'customer', lat: 12.99, lng: 80.24 }],
};
const loginBody = {
  type: 'object',
  required: ['email', 'password'],
  properties: { email, password: { type: 'string', maxLength: 200 } },
  examples: [{ email: 'customer@tomato.live', password: 'Tomato@123' }],
};

export function authRoutes(app, { db }) {
  const withToken = (user) => ({ token: signToken(app, user), user });

  app.post('/api/auth/register', { schema: { tags: ['Auth'], summary: 'Create an account', body: registerBody } }, async (req, reply) => {
    reply.code(201);
    return withToken(await register(db, req.body));
  });
  app.post('/api/auth/login', { schema: { tags: ['Auth'], summary: 'Get a token', body: loginBody } }, async (req) => withToken(await login(db, req.body)));
}
