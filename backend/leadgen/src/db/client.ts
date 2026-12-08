import { drizzle } from "drizzle-orm/node-postgres";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema.js";

export interface Db {
  db: NodePgDatabase<typeof schema>;
  pool: Pool;
}

/**
 * Connection pool for the shared Postgres instance. `search_path` is pinned to
 * the "leadgen" schema as a second isolation guard on top of drizzle's
 * schema-qualified queries: unqualified SQL can never reach besthire tables.
 */
export function createDb(connectionString: string): Db {
  const pool = new Pool({
    connectionString,
    options: "-c search_path=leadgen",
  });
  return { db: drizzle(pool, { schema }), pool };
}
