import { randomUUID } from 'node:crypto';
import { loadConfig } from '../config.js';
import { hashPassword } from '../modules/auth/password.js';
import { insertUsers } from '../modules/auth/repo.js';
import { createDb } from './pool.js';

const PASSWORD = 'Tomato@123'; // printed in the README on purpose
const USERS = [
  { role: 'admin', email: 'admin@tomato.live', name: 'Demo Admin' },
  { role: 'customer', email: 'customer@tomato.live', name: 'Demo Customer', lat: 12.99, lng: 80.24 },
  { role: 'restaurant', email: 'restaurant@tomato.live', name: 'Tomato Kitchen', lat: 12.97, lng: 80.22 },
  { role: 'rider', email: 'rider@tomato.live', name: 'Demo Rider', lat: 12.975, lng: 80.225 },
];
const MENU = [
  { name: 'Paneer roll', price_paise: 12000 },
  { name: 'Masala dosa', price_paise: 9000 },
  { name: 'Veg biryani', price_paise: 18000 },
  { name: 'Tomato soup', price_paise: 8000 },
  { name: 'Butter naan', price_paise: 4000 },
  { name: 'Filter coffee', price_paise: 3500 },
];

export async function seed(db) {
  const password_hash = await hashPassword(PASSWORD);
  await db.tx(async (client) => {
    await insertUsers(client, USERS.map((user) => ({ id: randomUUID(), password_hash, ...user })));
    // The row lock makes a second seed wait, so the menu is never added twice.
    const [restaurant] = await client.query("SELECT id FROM users WHERE email = 'restaurant@tomato.live' FOR UPDATE");
    await client.query(`
      INSERT INTO menu_items (restaurant_id, name, price_paise)
      SELECT $1, name, price_paise FROM json_to_recordset($2::json) AS x(name text, price_paise int)
      WHERE NOT EXISTS (SELECT 1 FROM menu_items WHERE restaurant_id = $1)`, [restaurant.id, JSON.stringify(MENU)]);
  });
}

if (process.argv[1] === import.meta.filename) {
  const db = createDb(loadConfig());
  try {
    await seed(db);
    console.log('Demo accounts and menu are in place.');
  } finally {
    await db.close();
  }
}
