import { badRequest } from '../../lib/errors.js';

const DEFAULT_TEST_PRICE = 10_000;
const MAX_TOTAL = 2_147_483_647; // the database column is a 32 bit integer

function priceItem(item, menu, isTest) {
  const { menu_item_id: id, name, qty, price } = item;
  const onMenu = id !== undefined
    ? menu.find((entry) => entry.id === id.toLowerCase())
    : price === undefined && menu.find((entry) => entry.name === name);
  if (onMenu) return { name: onMenu.name, qty, price_paise: onMenu.price_paise };
  if (!isTest) throw badRequest('VALIDATION_ERROR', `"${name ?? id}" is not on the menu. Use menu_item_id, or the exact menu name without a price`);
  return { name: name ?? id, qty, price_paise: price === undefined ? DEFAULT_TEST_PRICE : Math.round(price * 100) };
}

// All money here is whole paise, so nothing is lost to rounding.
export function priceItems(items, menu, isTest) {
  const priced = items.map((item) => priceItem(item, menu, isTest));
  const total = priced.reduce((sum, item) => sum + item.qty * item.price_paise, 0);
  if (total > MAX_TOTAL) throw badRequest('VALIDATION_ERROR', 'The order total is too large');
  return { items: priced, total };
}
