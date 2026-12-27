// Best rider first. A candidate is { id, distance_m, eval_batch, past_offers }.
export function rank(candidates, order) {
  // Test batches do not steal each other's riders. Real orders have no batch.
  const stranger = (c) => Number(order.eval_batch !== null && c.eval_batch !== order.eval_batch);
  return [...candidates].sort((a, b) =>
    stranger(a) - stranger(b) || a.past_offers - b.past_offers || a.distance_m - b.distance_m);
}
