// Enqueues resolve-domain for every company still at status "new".
// Useful after a discover run that predates the discover -> resolve handoff.
//
//   npm run pipeline:kick

import "dotenv/config";
import { eq } from "drizzle-orm";
import { createDb } from "../src/db/client.js";
import { companies } from "../src/db/schema.js";
import { parseConfig } from "../src/lib/config.js";
import { closeQueues, createQueues } from "../src/lib/queues/queues.js";
import { createWorkerConnection } from "../src/workers/index.js";

async function main(): Promise<void> {
  const config = parseConfig(process.env);
  const { db, pool } = createDb(config.DATABASE_URL);
  const connection = createWorkerConnection(config.REDIS_URL);
  const queues = createQueues(connection, { attempts: config.RETRY_MAX_ATTEMPTS });
  try {
    const rows = await db
      .select({ id: companies.id, name: companies.name })
      .from(companies)
      .where(eq(companies.status, "new"));
    for (const row of rows) {
      await queues["resolve-domain"].add("resolve-domain", { companyId: row.id });
      console.log(`enqueued resolve-domain: ${row.name} (${row.id})`);
    }
    console.log(`${rows.length} resolve-domain job(s) enqueued`);
  } finally {
    await closeQueues(queues);
    await connection.quit();
    await pool.end();
  }
}

void main();
