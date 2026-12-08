import {
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgSchema,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * Isolation rule: this service only ever touches the "leadgen" schema of the
 * shared Postgres instance. Every table and enum below is scoped to it.
 */
export const leadgen = pgSchema("leadgen");

export const companyStatusEnum = leadgen.enum("company_status", [
  "new",
  "domain_resolved",
  "enriched",
  "needs_contact",
  "skipped",
  "failed",
]);

export const skipReasonEnum = leadgen.enum("skip_reason", [
  "not_funding_news",
  "wrong_page",
  "not_software",
  "too_large",
  "no_domain",
]);

export const emailTierEnum = leadgen.enum("email_tier", [
  "site_founder",
  "site_pattern",
  "generic",
  "guess",
]);

export const emailStatusEnum = leadgen.enum("email_status", [
  "valid",
  "invalid",
  "catch_all",
  "unknown",
  "risky",
  "greylisted",
]);

export const emailGuessStatusEnum = leadgen.enum("email_guess_status", [
  "pending",
  "verifying",
  "completed",
  "failed",
  "suppressed",
]);

export const siteEmailKindEnum = leadgen.enum("site_email_kind", [
  "founder",
  "personal",
  "generic",
  "support",
]);

export const suppressionKindEnum = leadgen.enum("suppression_kind", ["email", "domain"]);

export const companies = leadgen.table(
  "companies",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    // Stable key for upserts before a domain is resolved (lowercased, punctuation-free).
    normalizedName: text("normalized_name").unique("companies_normalized_name_key"),
    domain: text("domain"),
    registrableDomain: text("registrable_domain").unique("companies_registrable_domain_key"),
    linkedinUrl: text("linkedin_url"),
    // Short company blurb taken from the homepage meta tags (used as JD fallback).
    description: text("description"),
    source: text("source").notNull(),
    sourceUrl: text("source_url").notNull(),
    round: text("round"),
    amountText: text("amount_text"),
    announcedAt: timestamp("announced_at", { withTimezone: true }),
    status: companyStatusEnum("status").notNull().default("new"),
    skipReason: skipReasonEnum("skip_reason"),
    // Why status=failed (kept separate from skip_reason, which is a product decision).
    failureReason: text("failure_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index("companies_status_idx").on(table.status),
    index("companies_source_idx").on(table.source),
  ],
);

export const founders = leadgen.table(
  "founders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    firstName: text("first_name").notNull(),
    lastName: text("last_name").notNull(),
    title: text("title"),
    evidenceUrl: text("evidence_url").notNull(),
    evidenceSnippet: text("evidence_snippet").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("founders_company_name_key").on(table.companyId, table.firstName, table.lastName),
    index("founders_company_id_idx").on(table.companyId),
  ],
);

export const founderEmails = leadgen.table(
  "founder_emails",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    founderId: uuid("founder_id").references(() => founders.id, { onDelete: "set null" }),
    firstName: text("first_name").notNull(),
    lastName: text("last_name").notNull(),
    domain: text("domain").notNull(),
    email: text("email").notNull().unique("founder_emails_email_key"),
    tier: emailTierEnum("tier").notNull(),
    status: emailStatusEnum("status").notNull().default("unknown"),
    confidence: numeric("confidence", { precision: 3, scale: 2 }).notNull(),
    pattern: text("pattern"),
    verifiedBy: text("verified_by"),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    sourceUrl: text("source_url"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("founder_emails_founder_id_idx").on(table.founderId),
    index("founder_emails_domain_idx").on(table.domain),
  ],
);

/**
 * Ladder snapshot persisted in email_guess_requests.candidates. Verification
 * outcomes live in founder_emails (keyed by email), so this stays the ranked
 * list as computed at request time.
 */
export interface StoredCandidate {
  email: string;
  tier: "site_founder" | "site_pattern" | "generic" | "guess";
  confidence: number;
  flagged: boolean;
  pattern?: string;
  source?: string;
  suppressed?: boolean;
}

/**
 * One POST /v1/email-guess call. Doubles as the 30-day cache entry: rows are
 * only reused while expires_at is in the future.
 */
export const emailGuessRequests = leadgen.table(
  "email_guess_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    firstName: text("first_name").notNull(),
    lastName: text("last_name").notNull(),
    domain: text("domain").notNull(),
    status: emailGuessStatusEnum("status").notNull().default("pending"),
    needsContact: boolean("needs_contact").notNull().default(false),
    bestEmail: text("best_email"),
    bestTier: emailTierEnum("best_tier"),
    bestConfidence: numeric("best_confidence", { precision: 3, scale: 2 }),
    candidates: jsonb("candidates").$type<StoredCandidate[]>().notNull(),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    index("email_guess_requests_lookup_idx").on(
      table.firstName,
      table.lastName,
      table.domain,
      table.createdAt,
    ),
    index("email_guess_requests_domain_idx").on(table.domain),
    index("email_guess_requests_expires_at_idx").on(table.expiresAt),
  ],
);

export const domainPatterns = leadgen.table("domain_patterns", {
  domain: text("domain").primaryKey(),
  // Nullable: mx_provider/catch_all facts can be recorded before a format is known.
  pattern: text("pattern"),
  evidenceCount: integer("evidence_count").notNull().default(0),
  catchAll: boolean("catch_all").notNull().default(false),
  mxProvider: text("mx_provider"),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export const siteEmails = leadgen.table(
  "site_emails",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    kind: siteEmailKindEnum("kind").notNull(),
    sourceUrl: text("source_url"),
  },
  (table) => [
    // Keeps crawl/enrichment upserts idempotent.
    unique("site_emails_company_email_key").on(table.companyId, table.email),
    index("site_emails_company_id_idx").on(table.companyId),
  ],
);

export const suppressionList = leadgen.table("suppression_list", {
  value: text("value").primaryKey(),
  kind: suppressionKindEnum("kind").notNull(),
  reason: text("reason").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const companyTraces = leadgen.table(
  "company_traces",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    step: text("step").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    tokensIn: integer("tokens_in"),
    tokensOut: integer("tokens_out"),
    costUsd: numeric("cost_usd", { precision: 10, scale: 6 }),
    outcome: text("outcome").notNull(),
    detail: jsonb("detail").$type<Record<string, unknown>>(),
  },
  (table) => [
    index("company_traces_company_id_idx").on(table.companyId),
    index("company_traces_step_idx").on(table.step),
  ],
);

export const events = leadgen.table(
  "events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ts: timestamp("ts", { withTimezone: true }).notNull().defaultNow(),
    level: text("level").notNull(),
    kind: text("kind").notNull(),
    companyId: uuid("company_id").references(() => companies.id, { onDelete: "set null" }),
    detail: jsonb("detail").$type<Record<string, unknown>>(),
  },
  (table) => [
    index("events_company_id_idx").on(table.companyId),
    index("events_ts_idx").on(table.ts),
    index("events_kind_idx").on(table.kind),
  ],
);

export const scrapeRuns = leadgen.table("scrape_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  source: text("source").notNull(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  itemsFound: integer("items_found").notNull().default(0),
  itemsNew: integer("items_new").notNull().default(0),
  error: text("error"),
});

export const crawlLog = leadgen.table(
  "crawl_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    url: text("url").notNull(),
    host: text("host").notNull(),
    statusCode: integer("status_code"),
    attempt: integer("attempt").notNull().default(1),
    error: text("error"),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("crawl_log_host_idx").on(table.host),
    index("crawl_log_fetched_at_idx").on(table.fetchedAt),
  ],
);
