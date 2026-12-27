export const findOrders = (client, ids) => client.query('SELECT * FROM orders WHERE id = ANY($1::uuid[])', [ids]);
