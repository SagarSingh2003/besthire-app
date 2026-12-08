import { describe, expect, it } from "vitest";
import { FirecrawlScraper, FirecrawlSearch, parseFirecrawlResults } from "../src/lib/search/firecrawl.js";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

describe("FirecrawlSearch", () => {
  it("posts the query with the bearer key and parses v2 results", async () => {
    let seenUrl = "";
    let seenInit: RequestInit | undefined;
    const search = new FirecrawlSearch({
      apiKey: "fc-key",
      fetchImpl: async (input, init) => {
        seenUrl = String(input);
        seenInit = init;
        return json({
          success: true,
          data: {
            web: [
              {
                title: "Acme raises",
                url: "https://techcrunch.com/acme",
                description: "Acme &amp; team",
              },
            ],
            news: [
              {
                title: "Acme news",
                url: "https://news.com/acme",
                description: "Founder Jane Doe",
              },
            ],
          },
        });
      },
    });

    const results = await search.search("acme founder");
    expect(seenUrl).toBe("https://api.firecrawl.dev/v2/search");
    expect(seenInit?.method).toBe("POST");
    expect((seenInit?.headers as Record<string, string>).authorization).toBe("Bearer fc-key");
    expect(JSON.parse(String(seenInit?.body))).toEqual({ query: "acme founder", limit: 10 });
    expect(results.map((r) => r.url)).toEqual([
      "https://techcrunch.com/acme",
      "https://news.com/acme",
    ]);
    expect(results[0]?.snippet).toBe("Acme & team");
  });

  it("parses the v1 array shape", () => {
    expect(
      parseFirecrawlResults({
        success: true,
        data: [{ title: "T", url: "https://a.com", description: "d" }],
      }),
    ).toEqual([{ title: "T", url: "https://a.com", snippet: "d" }]);
  });

  it("drops entries without a URL", () => {
    expect(parseFirecrawlResults({ data: { web: [{ title: "x" }] } })).toEqual([]);
  });

  it("surfaces HTTP and API errors", async () => {
    await expect(
      new FirecrawlSearch({
        apiKey: "k",
        fetchImpl: async () => new Response("nope", { status: 429 }),
      }).search("x"),
    ).rejects.toThrow(/429/);

    await expect(
      new FirecrawlSearch({
        apiKey: "k",
        fetchImpl: async () => json({ success: false, error: "bad query" }),
      }).search("x"),
    ).rejects.toThrow(/bad query/);
  });

  it("is disabled without a key", async () => {
    expect(new FirecrawlSearch({}).enabled).toBe(false);
    await expect(new FirecrawlSearch({}).search("x")).rejects.toThrow(/not configured/);
  });
});

describe("FirecrawlScraper", () => {
  it("scrapes markdown and links", async () => {
    let seenUrl = "";
    let seenBody: unknown = null;
    const scraper = new FirecrawlScraper({
      apiKey: "k",
      fetchImpl: async (input, init) => {
        seenUrl = String(input);
        seenBody = JSON.parse(String(init?.body));
        return json({
          success: true,
          data: {
            markdown: "# Team\nJane Doe is the CEO.",
            links: ["https://linkedin.com/company/acme"],
            metadata: { title: "Team" },
          },
        });
      },
    });

    const page = await scraper.scrape("https://acme.com/team");
    expect(seenUrl).toBe("https://api.firecrawl.dev/v2/scrape");
    expect(seenBody).toEqual({
      url: "https://acme.com/team",
      formats: ["markdown", "links"],
      onlyMainContent: true,
    });
    expect(page).toMatchObject({
      url: "https://acme.com/team",
      markdown: "# Team\nJane Doe is the CEO.",
      title: "Team",
      links: ["https://linkedin.com/company/acme"],
    });
  });

  it("caches pages and stops calling after a 429 until the cooldown ends", async () => {
    let now = 0;
    let calls = 0;
    const scraper = new FirecrawlScraper({
      apiKey: "k",
      now: () => now,
      cooldownMs: 1_000,
      cacheTtlMs: 10_000,
      fetchImpl: async () => {
        calls += 1;
        return calls === 1
          ? new Response("limited", { status: 429 })
          : json({ success: true, data: { markdown: "hello" } });
      },
    });

    expect(await scraper.scrape("https://a.com")).toBeNull();
    expect(scraper.isCoolingDown()).toBe(true);
    expect(await scraper.scrape("https://a.com")).toBeNull();
    expect(calls).toBe(1);

    now = 1_001;
    expect((await scraper.scrape("https://a.com"))?.markdown).toBe("hello");
    expect(calls).toBe(2);
    // Served from cache.
    await scraper.scrape("https://a.com");
    expect(calls).toBe(2);
  });

  it("returns null without a key or on failures", async () => {
    expect(await new FirecrawlScraper({}).scrape("https://a.com")).toBeNull();
    const httpError = new FirecrawlScraper({
      apiKey: "k",
      fetchImpl: async () => new Response("boom", { status: 500 }),
    });
    expect(await httpError.scrape("https://a.com")).toBeNull();
    const apiError = new FirecrawlScraper({
      apiKey: "k",
      fetchImpl: async () => json({ success: false, error: "bad" }),
    });
    expect(await apiError.scrape("https://a.com")).toBeNull();
  });
});
