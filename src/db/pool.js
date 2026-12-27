import pg from 'pg';

const RETRYABLE = new Set(['40001', '40P01']); // serialization failure, deadlock

export function createDb({ databaseUrl, production }) {
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max: 10,
    connectionTimeoutMillis: 5000,
    keepAlive: true,
    // shortcut: encrypted, but the server is not authenticated, because Supabase signs with its own CA. Upgrade by shipping that CA file.
    ssl: production ? { rejectUnauthorized: false } : false,
  });
  const logError = (err) => console.error('postgres:', err.code || err.message);
  pool.on('error', logError);
  // The pool stops listening while a client is checked out. Without this, a drop inside a transaction kills the process.
  pool.on('connect', (client) => client.on('error', logError));

  const query = async (sql, params) => (await pool.query(sql, params)).rows;

  async function attempt(fn) {
    const client = await pool.connect();
    let broken;
    try {
      await client.query('BEGIN');
      const result = await fn({ query: async (sql, params) => (await client.query(sql, params)).rows });
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch((rollbackErr) => { broken = rollbackErr; });
      throw err;
    } finally {
      client.release(broken);
    }
  }

  // fn may run twice, so it must contain SQL only.
  async function tx(fn) {
    try {
      return await attempt(fn);
    } catch (err) {
      if (!RETRYABLE.has(err.code)) throw err;
      return attempt(fn);
    }
  }

  return { query, tx, close: () => pool.end() };
}
