import { describe, expect, it } from "vitest";
import { parseConfig } from "../src/lib/config.js";

const base = {
  DATABASE_URL: "postgresql://besthire:besthire@localhost:5433/besthire",
  CONTACT_EMAIL: "dev@example.com",
};

describe("parseConfig", () => {
  it("applies defaults", () => {
    const config = parseConfig(base);
    expect(config.NODE_ENV).toBe("development");
    expect(config.PORT).toBe(4100);
    expect(config.HOST).toBe("0.0.0.0");
    expect(config.DOMAIN_SEARCH_PROVIDER).toBe("none");
    expect(config.SMTP_VERIFY_ENABLED).toBe(true);
    expect(config.HTTP_RATE_LIMIT_PER_SECOND).toBe(1);
    expect(config.HTTP_TIMEOUT_MS).toBe(15_000);
    expect(config.HTTP_MAX_REDIRECTS).toBe(5);
    expect(config.LLM_MODEL).toBe("gemini-3.5-flash-lite");
    expect(config.EMAIL_API_KEYS).toBe("");
    expect(config.EMAIL_API_RATE_LIMIT).toBe(60);
    expect(config.EMAIL_CACHE_DAYS).toBe(30);
    expect(config.EMAIL_VERIFY_MAX_CANDIDATES).toBe(5);
    expect(config.SMTP_PORT).toBe(25);
    expect(config.SMTP_MAX_PER_MX).toBe(2);
    expect(config.RETRY_BASE_MS).toBe(2_000);
    expect(config.RETRY_CAP_MS).toBe(300_000);
    expect(config.RETRY_MAX_ATTEMPTS).toBe(6);
    expect(config.ROBOTS_ENABLED).toBe(true);
    expect(config.QUEUE_CONCURRENCY).toBe(2);
    expect(config.ALERT_DEDUPE_MINUTES).toBe(15);
    expect(config.ALERT_CONSECUTIVE_429_THRESHOLD).toBe(5);
    expect(config.ALERT_SOURCE_SUCCESS_RATE).toBe(0.5);
    expect(config.LLM_COST_PER_1K_INPUT_USD).toBe(0);
    expect(config.LLM_COST_PER_1K_OUTPUT_USD).toBe(0);
    expect(config.RSS_FEEDS.split(",")).toHaveLength(4);
    expect(config.DISCOVER_INTERVAL_MS).toBe(1_800_000);
    expect(config.ARTICLE_MIN_TEXT_CHARS).toBe(280);
    expect(config.LLM_EXTRACT_ENABLED).toBe(false);
    expect(config.FOUNDER_SEARCH_ENABLED).toBe(false);
    expect(config.FIRECRAWL_MAX_SCRAPES_PER_COMPANY).toBe(3);
    expect(config.FIRECRAWL_COOLDOWN_MS).toBe(900000);
  });

  it("rejects malformed feed URLs", () => {
    expect(() => parseConfig({ ...base, RSS_FEEDS: "https://ok.com/feed,not-a-url" })).toThrow(
      /RSS_FEEDS/,
    );
    expect(() =>
      parseConfig({ ...base, RSS_FEEDS: "https://ok.com/feed,https://two.com/feed" }),
    ).not.toThrow();
  });

  it("requires DATABASE_URL and CONTACT_EMAIL", () => {
    expect(() => parseConfig({})).toThrow();
    expect(() => parseConfig({ DATABASE_URL: base.DATABASE_URL })).toThrow();
    expect(() => parseConfig({ CONTACT_EMAIL: base.CONTACT_EMAIL })).toThrow();
  });

  it("rejects -latest model aliases", () => {
    expect(() => parseConfig({ ...base, LLM_MODEL: "gemini-latest" })).toThrow(/latest/i);
  });

  it("requires Google CSE credentials when the provider is google-cse", () => {
    expect(() => parseConfig({ ...base, DOMAIN_SEARCH_PROVIDER: "google-cse" })).toThrow();
    expect(() =>
      parseConfig({
        ...base,
        DOMAIN_SEARCH_PROVIDER: "google-cse",
        GOOGLE_CSE_API_KEY: "key",
      }),
    ).toThrow();
    const config = parseConfig({
      ...base,
      DOMAIN_SEARCH_PROVIDER: "google-cse",
      GOOGLE_CSE_API_KEY: "key",
      GOOGLE_CSE_CX: "cx",
    });
    expect(config.DOMAIN_SEARCH_PROVIDER).toBe("google-cse");
  });

  it("parses booleans and numbers from strings", () => {
    const config = parseConfig({
      ...base,
      SMTP_VERIFY_ENABLED: "false",
      HTTP_RATE_LIMIT_PER_SECOND: "5",
      PORT: "4200",
    });
    expect(config.SMTP_VERIFY_ENABLED).toBe(false);
    expect(config.HTTP_RATE_LIMIT_PER_SECOND).toBe(5);
    expect(config.PORT).toBe(4200);
  });
});
