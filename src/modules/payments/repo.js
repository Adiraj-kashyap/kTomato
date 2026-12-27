// Returns false when the event id was used before. A parallel insert of the same id waits here until the first one commits.
export async function insertEvent(client, event) {
  const rows = await client.query(`
    INSERT INTO payment_events (id, order_id, body_hash, amount_paise, outcome) VALUES ($1, $2, $3, $4, $5)
    ON CONFLICT (id) DO NOTHING RETURNING id`, [event.id, event.order_id, event.body_hash, event.amount_paise, event.outcome]);
  return rows.length === 1;
}

export async function findEventHash(client, id) {
  const [event] = await client.query('SELECT body_hash FROM payment_events WHERE id = $1', [id]);
  return event.body_hash;
}

// Call it with the order locked.
export const setPaymentStatus = (client, orderId, paymentStatus) => client.query(`
  WITH paid AS (UPDATE orders SET payment_status = $2 WHERE id = $1 RETURNING id)
  INSERT INTO order_events (order_id, type, data, actor_role, at)
  SELECT id, 'PAYMENT', $3, 'system', clock_timestamp() FROM paid`, [orderId, paymentStatus, JSON.stringify({ payment_status: paymentStatus })]);
