import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Static migration guard (no database needed). Fails if the generated drizzle
 * migration drifts from the schema definition or escapes the "leadgen" schema.
 */
const drizzleDir = fileURLToPath(new URL("../drizzle", import.meta.url));

const expectedTables = [
  "companies",
  "founders",
  "founder_emails",
  "domain_patterns",
  "site_emails",
  "suppression_list",
  "company_traces",
  "events",
  "scrape_runs",
  "crawl_log",
  "email_guess_requests",
] as const;

const expectedEnums = [
  "company_status",
  "skip_reason",
  "email_tier",
  "email_status",
  "site_email_kind",
  "suppression_kind",
  "email_guess_status",
] as const;

function migrationSql(): string {
  return readdirSync(drizzleDir)
    .filter((file) => file.endsWith(".sql"))
    .sort()
    .map((file) => readFileSync(join(drizzleDir, file), "utf8"))
    .join("\n");
}

describe("drizzle migration", () => {
  it("has at least one journal entry", () => {
    const journal = JSON.parse(
      readFileSync(join(drizzleDir, "meta", "_journal.json"), "utf8"),
    ) as { entries: unknown[] };
    expect(journal.entries.length).toBeGreaterThan(0);
  });

  it("creates the leadgen schema", () => {
    expect(migrationSql()).toMatch(/CREATE SCHEMA (IF NOT EXISTS )?"leadgen"/);
  });

  it("creates every table and enum in the leadgen schema", () => {
    const sql = migrationSql();
    for (const table of expectedTables) {
      expect(sql, `missing table ${table}`).toContain(`CREATE TABLE "leadgen"."${table}"`);
    }
    for (const name of expectedEnums) {
      expect(sql, `missing enum ${name}`).toContain(`CREATE TYPE "leadgen"."${name}"`);
    }
  });

  it("never creates objects outside the leadgen schema", () => {
    const sql = migrationSql();
    const createdSchemas = [...sql.matchAll(/CREATE (?:TABLE|TYPE) "([^"]+)"/g)].map(
      (match) => match[1],
    );
    expect(createdSchemas.length).toBeGreaterThanOrEqual(
      expectedTables.length + expectedEnums.length,
    );
    for (const schemaName of createdSchemas) {
      expect(schemaName).toBe("leadgen");
    }
  });
});
