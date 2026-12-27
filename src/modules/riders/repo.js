export const openOffers = (client, riderId) => client.query(`
  SELECT f.id AS offer_id, f.order_id, f.expires_at, f.distance_m,
         json_build_object('lat', o.pickup_lat, 'lng', o.pickup_lng) AS pickup
  FROM offers f JOIN orders o ON o.id = f.order_id
  WHERE f.rider_id = $1 AND f.status = 'PENDING' AND f.expires_at > now()
  ORDER BY f.expires_at`, [riderId]);
