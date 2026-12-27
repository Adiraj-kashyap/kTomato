import { ridersWithOffers } from './repo.js';

// Nearly every poll finds nothing. One query a second answers all of those, and only riders on this list cost a query of their own.
// It is a hint: Postgres still decides what a listed rider sees, and an offer made by another process shows up when the list expires.
const FRESH_MS = 1000;

const hints = new WeakMap(); // one per database, because tests open several in one process
function hintOf(db) {
  if (!hints.has(db)) hints.set(db, { riders: new Set(), added: new Set(), until: 0, refreshing: null });
  return hints.get(db);
}

async function refresh(db, hint) {
  const until = performance.now() + FRESH_MS; // counted from before the query, so its answer is never older than this
  hint.added = new Set();
  try {
    const riders = await ridersWithOffers(db);
    hint.riders = new Set([...riders, ...hint.added]); // the query may have missed an offer made while it ran
    hint.until = until;
  } finally {
    hint.refreshing = null;
  }
}

// Call after the commit that made the offer.
export function noteOffer(db, riderId) {
  const hint = hintOf(db);
  hint.riders.add(riderId);
  hint.added.add(riderId);
}

export async function mayHaveOffer(db, riderId) {
  const hint = hintOf(db);
  if (performance.now() >= hint.until) await (hint.refreshing ??= refresh(db, hint));
  return hint.riders.has(riderId);
}
