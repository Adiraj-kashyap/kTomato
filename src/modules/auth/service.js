import { randomUUID } from 'node:crypto';
import { conflict, unauthenticated } from '../../lib/errors.js';
import { hashPassword, verifyPassword } from './password.js';
import { findByEmail, insertUsers } from './repo.js';

const publicUser = ({ id, email, name, role }) => ({ id, email, name, role });

export async function register(db, { email, password, name, role, lat, lng }) {
  const user = { id: randomUUID(), email: email.toLowerCase(), name, role, lat, lng, password_hash: await hashPassword(password) };
  const added = await insertUsers(db, [user]);
  if (!added.length) throw conflict('EMAIL_TAKEN', 'This email already has an account');
  return publicUser(user);
}

export async function login(db, { email, password }) {
  const user = await findByEmail(db, email.toLowerCase());
  if (!await verifyPassword(password, user?.password_hash)) throw unauthenticated('BAD_CREDENTIALS', 'Wrong email or password');
  return publicUser(user);
}
