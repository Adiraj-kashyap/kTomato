import { createHash } from 'node:crypto';

const DROP_ALIASES = ['delivery_location', 'delivery', 'dropoff', 'location'];
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function rename(object, field, aliases) {
  for (const alias of aliases) {
    if (object[field] !== undefined || object[alias] === undefined) continue;
    object[field] = object[alias];
    delete object[alias];
  }
}

// Runs before validation, so any shape can arrive here. The schema refuses what is wrong afterwards.
export function normalise(body) {
  if (!isObject(body)) return;
  rename(body, 'restaurant_id', ['restaurantId']);
  rename(body, 'drop', DROP_ALIASES);
  if (!Array.isArray(body.items)) return;
  for (const item of body.items.filter(isObject)) {
    rename(item, 'qty', ['quantity']);
    rename(item, 'menu_item_id', ['item_id']);
    if (typeof item.menu_item_id === 'number') item.menu_item_id = String(item.menu_item_id);
  }
}

const sortKeys = (_, value) => (isObject(value)
  ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
  : value);

export const hashBody = (body) => createHash('sha256').update(JSON.stringify(body, sortKeys)).digest('hex');
