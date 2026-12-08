#!/usr/bin/env node
// `npm run status` - mirrors GET /v1/status against the database directly.

import "dotenv/config";
import { createDb } from "../db/client.js";
import { parseConfig } from "../lib/config.js";
import { DrizzleStatusProvider } from "../lib/status.js";
import { formatStatus } from "../lib/status-format.js";

async function main(): Promise<void> {
  const config = parseConfig(process.env);
  const { db, pool } = createDb(config.DATABASE_URL);
  try {
    const snapshot = await new DrizzleStatusProvider(db).snapshot();
    console.log(formatStatus(snapshot));
  } finally {
    await pool.end();
  }
}

void main();
