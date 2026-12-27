// One statement for any number of users, so 500 riders cost one round trip and are saved together or not at all.
// Returns the ids that were inserted. A user whose email is taken is skipped.
export async function insertUsers(client, users) {
  const rows = await client.query(`
    WITH input AS (
      SELECT * FROM json_to_recordset($1::json) AS x(id uuid, role text, email text, password_hash text, name text,
        lat double precision, lng double precision, eval_batch uuid, capacity int)
    ), added AS (
      INSERT INTO users (id, role, email, password_hash, name, lat, lng, eval_batch)
      SELECT id, role, email, password_hash, name, lat, lng, eval_batch FROM input
      ON CONFLICT DO NOTHING
      RETURNING id, role
    ), added_riders AS (
      INSERT INTO riders (id, capacity)
      SELECT id, coalesce(input.capacity, 2) FROM added JOIN input USING (id) WHERE added.role = 'rider'
    )
    SELECT id FROM added`, [JSON.stringify(users)]);
  return rows.map((row) => row.id);
}

export async function findByEmail(client, email) {
  const [user] = await client.query('SELECT id, role, email, name, password_hash FROM users WHERE email = $1', [email]);
  return user;
}
