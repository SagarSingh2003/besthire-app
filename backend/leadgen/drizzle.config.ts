import "dotenv/config";
import { defineConfig } from "drizzle-kit";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is required for drizzle-kit");

export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: { url },
  // Isolation: all migrations (and their bookkeeping table) live in "leadgen".
  migrations: { schema: "leadgen", table: "__drizzle_migrations" },
  strict: true,
  verbose: true,
});
