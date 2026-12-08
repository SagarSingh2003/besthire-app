import { describe, expect, it } from "vitest";
import {
  runDiscover,
  type DiscoverStore,
  type EventInput,
  type ScrapeRunInput,
  type UpsertCompanyInput,
} from "../src/lib/discover/discover.js";
import type { Extraction, ExtractionInput, Extractor } from "../src/lib/extract/types.js";
import type { FundingItem, Source } from "../src/sources/types.js";

class MemoryStore implements DiscoverStore {
  companies: Array<{ id: string; name: string; domain?: string | null }> = [];
  runs: ScrapeRunInput[] = [];
  events: EventInput[] = [];
  lastRun: Date | null = null;
  stats: Array<{ source: string; itemsFound: number; itemsNew: number; error?: string }> = [];

  async lastRunAt() {
    return this.lastRun;
  }

  async upsertCompany(input: UpsertCompanyInput) {
    const key = input.domain ?? input.name.toLowerCase();
    const existing = this.companies.find((c) => (c.domain ?? c.name.toLowerCase()) === key);
    if (existing) return { id: existing.id, created: false };
    const row = { id: `c-${this.companies.length + 1}`, name: input.name, domain: input.domain ?? null };
    this.companies.push(row);
    return { id: row.id, created: true };
  }

  async recordScrapeRun(run: ScrapeRunInput) {
    this.runs.push(run);
  }

  async recordEvent(event: EventInput) {
    this.events.push(event);
  }
}

const item = (title: string, url: string, extra: Partial<FundingItem> = {}): FundingItem => ({
  source: "s",
  title,
  url,
  ...extra,
});
const source = (name: string, items: FundingItem[]): Source => ({
  name,
  fetchNew: async () => items,
});
const extraction = (over: Partial<Extraction> = {}): Extraction => ({
  isFundingNews: true,
  company: "Acme",
  round: null,
  amount: null,
  mentionedFounders: [],
  source: "rules",
  ...over,
});
const extractorOf = (fn: (input: ExtractionInput) => Extraction | Promise<Extraction>): Extractor => ({
  extract: async (input) => fn(input),
});

describe("runDiscover", () => {
  it("takes turns across sources in one run", async () => {
    const order: string[] = [];
    const store = new MemoryStore();
    await runDiscover({
      sources: [
        source("a", [item("A1", "https://a.com/1"), item("A2", "https://a.com/2")]),
        source("b", [item("B1", "https://b.com/1")]),
        source("c", [item("C1", "https://c.com/1")]),
      ],
      extractor: extractorOf((input) => {
        order.push(input.title);
        return extraction({ company: input.title });
      }),
      fetchArticleText: async () => null,
      store,
    });
    expect(order).toEqual(["A1", "B1", "C1", "A2"]);
  });

  it("never processes the same company twice in a run", async () => {
    const store = new MemoryStore();
    const result = await runDiscover({
      sources: [
        source("a", [item("Acme raises $1M", "https://a.com/1")]),
        source("b", [item("Acme lands seed round", "https://b.com/1")]),
      ],
      extractor: extractorOf(() => extraction({ company: "Acme" })),
      fetchArticleText: async () => null,
      store,
    });
    expect(result.processed).toBe(1);
    expect(store.companies).toHaveLength(1);
  });

  it("fetches the article only when the summary is too short", async () => {
    const fetched: string[] = [];
    const store = new MemoryStore();
    await runDiscover({
      sources: [
        source("a", [
          item("Acme raises $1M", "https://a.com/1", { summary: "tiny" }),
          item("Beta raises $2M", "https://a.com/2", { summary: "x".repeat(400) }),
        ]),
      ],
      extractor: extractorOf((input) => extraction({ company: input.title.split(" ")[0] ?? "X" })),
      fetchArticleText: async (url) => {
        fetched.push(url);
        return "Full article body for Acme.";
      },
      store,
    });
    expect(fetched).toEqual(["https://a.com/1"]);
  });

  it("skips non-funding items and names the company in the skip event", async () => {
    const store = new MemoryStore();
    const result = await runDiscover({
      sources: [source("a", [item("Weekly roundup", "https://a.com/1")])],
      extractor: extractorOf(() => extraction({ isFundingNews: false, company: "Acme" })),
      fetchArticleText: async () => null,
      store,
    });
    expect(result.skipped[0]).toMatchObject({ company: "Acme", reason: "not_funding_news" });
    expect(store.events[0]?.detail).toMatchObject({ company: "Acme", reason: "not_funding_news" });
    expect(store.companies).toHaveLength(0);
  });

  it("skips wrong_page when the candidate site is a known article/job-board host", async () => {
    const store = new MemoryStore();
    const result = await runDiscover({
      sources: [source("a", [item("Acme raises $1M", "https://a.com/1")])],
      extractor: extractorOf(() => extraction({ company: "Acme" })),
      fetchArticleText: async () =>
        `<p>Acme raised money. <a href="https://www.linkedin.com/company/acme">Acme</a></p>`,
      store,
    });
    expect(result.skipped[0]).toMatchObject({ company: "Acme", reason: "wrong_page" });
    expect(store.events[0]?.detail).toMatchObject({ company: "Acme", reason: "wrong_page" });
    expect(store.companies).toHaveLength(0);
  });

  it("lets the model label unknown hosts", async () => {
    const store = new MemoryStore();
    const result = await runDiscover({
      sources: [source("a", [item("Acme raises $1M", "https://a.com/1")])],
      extractor: extractorOf(() => extraction({ company: "Acme" })),
      fetchArticleText: async () => `<a href="https://acme.com">Acme</a>`,
      pageClassifier: { classify: async () => "wrong_page" },
      store,
    });
    expect(result.skipped[0]).toMatchObject({ company: "Acme", reason: "wrong_page" });
  });

  it("upserts the candidate domain when the page is a real company site", async () => {
    const store = new MemoryStore();
    await runDiscover({
      sources: [source("a", [item("Acme raises $1M", "https://a.com/1")])],
      extractor: extractorOf(() => extraction({ company: "Acme" })),
      fetchArticleText: async () => `<a href="https://www.acme.com">Acme</a>`,
      store,
    });
    expect(store.companies[0]).toMatchObject({ name: "Acme", domain: "acme.com" });
  });

  it("writes one scrape_runs row per source and reports stats", async () => {
    const store = new MemoryStore();
    const stats: string[] = [];
    await runDiscover({
      sources: [
        source("a", [item("Acme raises $1M", "https://a.com/1"), item("Beta raises $2M", "https://a.com/2")]),
        source("b", [item("Gamma raises $3M", "https://b.com/1")]),
      ],
      extractor: extractorOf((input) => extraction({ company: input.title.split(" ")[0] ?? "X" })),
      fetchArticleText: async () => null,
      store,
      onSourceStats: (s) => {
        stats.push(`${s.source}:${s.itemsFound}:${s.itemsNew}`);
      },
    });
    expect(store.runs).toHaveLength(2);
    expect(store.runs[0]).toMatchObject({ source: "a", itemsFound: 2, itemsNew: 2, error: null });
    expect(store.runs[1]).toMatchObject({ source: "b", itemsFound: 1, itemsNew: 1, error: null });
    expect(stats).toEqual(["a:2:2", "b:1:1"]);
  });

  it("keeps only the newest items per source", async () => {
    const order: string[] = [];
    await runDiscover({
      sources: [
        source("a", [
          item("Old", "https://a.com/1", { publishedAt: new Date("2026-12-01") }),
          item("Newest", "https://a.com/2", { publishedAt: new Date("2026-12-03") }),
          item("Middle", "https://a.com/3", { publishedAt: new Date("2026-12-02") }),
        ]),
      ],
      extractor: extractorOf((input) => {
        order.push(input.title);
        return extraction({ company: input.title });
      }),
      fetchArticleText: async () => null,
      store: new MemoryStore(),
      maxItemsPerSource: 2,
    });
    expect(order).toEqual(["Newest", "Middle"]);
  });

  it("uses the last successful run as the since watermark", async () => {
    const store = new MemoryStore();
    store.lastRun = new Date("2026-12-01T00:00:00Z");
    const sinceArgs: Date[] = [];
    await runDiscover({
      sources: [
        {
          name: "a",
          fetchNew: async (since) => {
            sinceArgs.push(since);
            return [];
          },
        },
      ],
      extractor: extractorOf(() => extraction()),
      fetchArticleText: async () => null,
      store,
    });
    expect(sinceArgs[0]?.toISOString()).toBe("2026-12-01T00:00:00.000Z");
  });

  it("propagates extraction failures (retryable) but still records the runs", async () => {
    const store = new MemoryStore();
    await expect(
      runDiscover({
        sources: [source("a", [item("Acme raises $1M", "https://a.com/1")])],
        extractor: extractorOf(() => {
          throw new Error("LLM down");
        }),
        fetchArticleText: async () => null,
        store,
      }),
    ).rejects.toThrow("LLM down");
    expect(store.runs).toHaveLength(1);
    expect(store.runs[0]?.error).toBe("LLM down");
  });
});
