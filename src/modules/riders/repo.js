export const openOffers = (client, riderId) => client.query(`
  SELECT f.id AS offer_id, f.order_id, f.expires_at, f.distance_m, f.batch,
         json_build_object('lat', o.pickup_lat, 'lng', o.pickup_lng) AS pickup
  FROM offers f JOIN orders o ON o.id = f.order_id
  WHERE f.rider_id = $1 AND f.status = 'PENDING' AND f.expires_at > now()
  ORDER BY f.expires_at`, [riderId]);

export async function ridersWithOffers(client) {
  const rows = await client.query("SELECT rider_id FROM offers WHERE status = 'PENDING' AND expires_at > now()");
  return rows.map((row) => row.rider_id);
}
