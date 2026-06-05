/**
 * Postgres connection pool and a couple of helpers.
 *
 * We use `pg` directly rather than an ORM because the schema is small,
 * the queries are mostly hand-tuned, and we want to see exactly what SQL
 * is hitting the database. ORMs hide that, and the abstraction is wrong
 * for the edge-builder phase, which is pure SQL by design.
 */
import pg from "pg";
import { config } from "./config.js";
import { createLogger } from "./log.js";

const log = createLogger("db");

// Single shared pool. Neon's connection limits on free tier are tight, so
// we keep this small. The scraper is sequential per phase anyway.
export const pool = new pg.Pool({
  connectionString: config.databaseUrl,
  max: 5,
  idleTimeoutMillis: 30_000,
  // Required for Neon (and most managed Postgres). The cert handling
  // depends on the connection string; sslmode=require usually wins.
  ssl: { rejectUnauthorized: false },
});

pool.on("error", (err) => {
  log.error("idle client error", { message: err.message });
});

/**
 * Run a single query. Logs the timing for slow ones.
 */
export async function query<T extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  params?: ReadonlyArray<unknown>,
): Promise<pg.QueryResult<T>> {
  const start = Date.now();
  const result = await pool.query<T>(text, params as unknown[] | undefined);
  const elapsed = Date.now() - start;
  if (elapsed > 500) {
    log.warn("slow query", { ms: elapsed, sql: text.slice(0, 100) });
  } else {
    log.debug("query", { ms: elapsed, rows: result.rowCount });
  }
  return result;
}

/**
 * Run a function inside a transaction. Commits on success, rolls back on throw.
 * Caller gets a client they can run multiple queries against.
 */
export async function withTransaction<T>(
  fn: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Cleanly close the pool. Call this from CLI exit handlers so the
 * process doesn't hang on lingering connections.
 */
export async function closePool(): Promise<void> {
  await pool.end();
}
