import { z } from "zod";

/**
 * Every environment variable the service reads is declared here and validated
 * once at startup. `.env.example` is the canonical list.
 */
export const configSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().positive().default(4100),
    HOST: z.string().min(1).default("0.0.0.0"),
    LOG_LEVEL: z
      .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
      .default("info"),

    // Shared Postgres instance with besthire; only the "leadgen" schema is used.
    DATABASE_URL: z.url(),
    REDIS_URL: z.url().default("redis://localhost:6379"),

    // Honest User-Agent contact for outbound HTTP requests.
    CONTACT_EMAIL: z.email(),

    // LLM: exact, pinned model id. "-latest" aliases are rejected on purpose.
    LLM_PROVIDER: z.enum(["gemini"]).default("gemini"),
    LLM_MODEL: z
      .string()
      .min(1)
      .refine((model) => !model.toLowerCase().endsWith("-latest"), {
        message: 'LLM_MODEL must be an exact model id, not a "-latest" alias',
      })
      .default("gemini-3.5-flash-lite"),
    LLM_API_KEY: z.string().optional(),
    // Optional pricing so LLM cost is reported in metrics (USD per 1K tokens).
    LLM_COST_PER_1K_INPUT_USD: z.coerce.number().nonnegative().default(0),
    LLM_COST_PER_1K_OUTPUT_USD: z.coerce.number().nonnegative().default(0),

    // Domain discovery.
    DOMAIN_SEARCH_PROVIDER: z.enum(["none", "google-cse"]).default("none"),
    GOOGLE_CSE_API_KEY: z.string().optional(),
    GOOGLE_CSE_CX: z.string().optional(),

    // SMTP verification (EHLO / MAIL FROM / RCPT TO only; never sends email).
    SMTP_VERIFY_ENABLED: z
      .enum(["true", "false", "1", "0"])
      .default("true")
      .transform((value) => value === "true" || value === "1"),

    // SMTP verifier tuning: port, socket timeout, per-MX concurrency, breaker.
    SMTP_PORT: z.coerce.number().int().positive().default(25),
    SMTP_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),
    SMTP_MAX_PER_MX: z.coerce.number().int().positive().default(2),
    SMTP_BREAKER_THRESHOLD: z.coerce.number().int().positive().default(3),
    SMTP_BREAKER_COOLDOWN_MS: z.coerce.number().int().positive().default(60_000),

    // Email guess API (/v1/email-guess). Keys are comma-separated.
    EMAIL_API_KEYS: z.string().default(""),
    EMAIL_API_RATE_LIMIT: z.coerce.number().int().positive().default(60), // per key per minute
    EMAIL_CACHE_DAYS: z.coerce.number().int().positive().default(30),
    EMAIL_VERIFY_MAX_CANDIDATES: z.coerce.number().int().positive().default(5),

    // Optional third-party verifier used as fallback. Both values or neither.
    EMAIL_VERIFIER_URL: z.url().optional(),
    EMAIL_VERIFIER_API_KEY: z.string().min(1).optional(),
    // After a 429/402 from the verifier (free tier), stop calling it for a while.
    EMAIL_VERIFIER_COOLDOWN_MS: z.coerce.number().int().positive().default(15 * 60 * 1000),

    // Shared HTTP client.
    HTTP_RATE_LIMIT_PER_SECOND: z.coerce.number().positive().default(1),
    HTTP_TIMEOUT_MS: z.coerce.number().int().positive().default(15_000),
    HTTP_MAX_REDIRECTS: z.coerce.number().int().nonnegative().default(5),
    HTTP_RATE_LIMIT_BURST: z.coerce.number().int().positive().default(1),
    ROBOTS_ENABLED: z
      .enum(["true", "false", "1", "0"])
      .default("true")
      .transform((value) => value === "true" || value === "1"),
    ROBOTS_CACHE_TTL_MS: z.coerce.number().int().positive().default(3_600_000),

    // Retry policy shared by the HTTP client and BullMQ jobs.
    // Full jitter: random(0, min(cap, base * 2^attempt)).
    RETRY_BASE_MS: z.coerce.number().int().positive().default(2_000),
    RETRY_CAP_MS: z.coerce.number().int().positive().default(300_000),
    RETRY_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(6),

    // LLM calls can be much slower than web fetches; keep their own timeout.
    LLM_TIMEOUT_MS: z.coerce.number().int().positive().default(60_000),
    // Client-side cap so a free-tier per-minute quota is not blown up.
    LLM_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(6),

    // BullMQ workers.
    QUEUE_CONCURRENCY: z.coerce.number().int().positive().default(2),

    // Slack alerting (webhook optional; alerts are no-ops without it).
    SLACK_WEBHOOK_URL: z.url().optional(),
    ALERT_DEDUPE_MINUTES: z.coerce.number().int().positive().default(15),
    ALERT_CONSECUTIVE_429_THRESHOLD: z.coerce.number().int().positive().default(5),
    ALERT_SOURCE_SUCCESS_RATE: z.coerce.number().min(0).max(1).default(0.5),

    // Discover worker (stage 5).
    // Comma-separated RSS feeds. More sources = just append URLs.
    RSS_FEEDS: z
      .string()
      .default(
        [
          "https://techcrunch.com/category/venture/feed/",
          "https://entrackr.com/rss",
          "https://inc42.com/feed/",
          "https://news.crunchbase.com/feed/",
        ].join(","),
      ),
    DISCOVER_INTERVAL_MS: z.coerce.number().int().positive().default(30 * 60 * 1000),
    // A poller only needs the newest items; older ones were handled last run.
    DISCOVER_MAX_ITEMS_PER_SOURCE: z.coerce.number().int().positive().default(10),
    // Below this many characters of summary, the article page is fetched.
    ARTICLE_MIN_TEXT_CHARS: z.coerce.number().int().positive().default(280),
    // Optional LLM extractor (rule-based extraction always runs first).
    LLM_EXTRACT_ENABLED: z
      .enum(["true", "false", "1", "0"])
      .default("false")
      .transform((value) => value === "true" || value === "1"),

    // Keyless web-search fallback for founder names (DuckDuckGo HTML).
    // Off by default: it scrapes a search engine, which can be blocked.
    FOUNDER_SEARCH_ENABLED: z
      .enum(["true", "false", "1", "0"])
      .default("false")
      .transform((value) => value === "true" || value === "1"),
    // When set, Brave Search is used instead of DuckDuckGo (official API).
    BRAVE_SEARCH_API_KEY: z.string().min(1).optional(),
    // When set, Firecrawl Search is preferred over Brave/DuckDuckGo.
    FIRECRAWL_API_KEY: z.string().min(1).optional(),
    // Rendered-page scraping through Firecrawl (plain HTTP is the fallback).
    FIRECRAWL_MAX_SCRAPES_PER_COMPANY: z.coerce.number().int().positive().default(3),
    FIRECRAWL_COOLDOWN_MS: z.coerce.number().int().positive().default(15 * 60 * 1000),
    FIRECRAWL_CACHE_TTL_MS: z.coerce.number().int().positive().default(7 * 24 * 60 * 60 * 1000),
  })
  .superRefine((config, ctx) => {
    if (config.DOMAIN_SEARCH_PROVIDER !== "google-cse") {
      // no extra requirements for other providers
    } else {
      if (!config.GOOGLE_CSE_API_KEY) {
        ctx.addIssue({
          code: "custom",
          path: ["GOOGLE_CSE_API_KEY"],
          message: "GOOGLE_CSE_API_KEY is required when DOMAIN_SEARCH_PROVIDER=google-cse",
        });
      }
      if (!config.GOOGLE_CSE_CX) {
        ctx.addIssue({
          code: "custom",
          path: ["GOOGLE_CSE_CX"],
          message: "GOOGLE_CSE_CX is required when DOMAIN_SEARCH_PROVIDER=google-cse",
        });
      }
    }
    if (Boolean(config.EMAIL_VERIFIER_URL) !== Boolean(config.EMAIL_VERIFIER_API_KEY)) {
      ctx.addIssue({
        code: "custom",
        path: ["EMAIL_VERIFIER_URL"],
        message: "EMAIL_VERIFIER_URL and EMAIL_VERIFIER_API_KEY must be set together",
      });
    }
    for (const feed of config.RSS_FEEDS.split(",").map((f) => f.trim()).filter(Boolean)) {
      if (!z.url().safeParse(feed).success) {
        ctx.addIssue({
          code: "custom",
          path: ["RSS_FEEDS"],
          message: `Invalid feed URL: ${feed}`,
        });
      }
    }
  });

export type Config = z.infer<typeof configSchema>;

/** Pure parser so tests never depend on the real process environment. */
export function parseConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return configSchema.parse(env);
}
