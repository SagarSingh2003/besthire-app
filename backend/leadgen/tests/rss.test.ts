import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseFeed } from "../src/sources/rss-parse.js";
import { createRssSources, RssSource, sourceNameFromUrl } from "../src/sources/rss.js";

const fixture = (path: string) => readFileSync(new URL(`./fixtures/${path}`, import.meta.url), "utf8");

describe("parseFeed", () => {
  it("parses RSS items with dates and summaries", () => {
    const entries = parseFeed(fixture("rss/techcrunch.xml"));
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({
      title: "Acme AI raises $12M Series A to automate compliance",
      link: "https://techcrunch.com/2026/12/05/acme-ai-raises-12m/",
    });
    expect(entries[0]?.publishedAt?.toISOString()).toBe("2026-12-05T14:00:00.000Z");
    expect(entries[0]?.summary).toContain("compliance automation");
    expect(entries[1]?.summary).toContain("roundup & hands-on");
  });

  it("parses Atom entries (link href, published date)", () => {
    const entries = parseFeed(fixture("rss/crunchbase.xml"));
    expect(entries).toHaveLength(1);
    expect(entries[0]?.link).toBe("https://news.crunchbase.com/cloud/nimbus-closes-30m/");
    expect(entries[0]?.publishedAt?.toISOString()).toBe("2026-12-06T10:00:00.000Z");
  });

  it("ignores entries without a title or link", () => {
    expect(parseFeed("<rss><channel><item><title>x</title></item></channel></rss>")).toEqual([]);
  });
});

describe("RssSource", () => {
  const since = new Date("2026-12-05T00:00:00Z");

  it("returns only items newer than since", async () => {
    const source = new RssSource({
      name: "techcrunch",
      feedUrl: "https://feed.test/tc",
      fetchText: async () => fixture("rss/techcrunch.xml"),
    });
    const items = await source.fetchNew(since);
    expect(items.map((i) => i.title)).toEqual([
      "Acme AI raises $12M Series A to automate compliance",
    ]);
    expect(items[0]?.source).toBe("techcrunch");
  });

  it("returns everything with an epoch watermark", async () => {
    const source = new RssSource({
      name: "techcrunch",
      feedUrl: "https://feed.test/tc",
      fetchText: async () => fixture("rss/techcrunch.xml"),
    });
    expect(await source.fetchNew(new Date(0))).toHaveLength(2);
  });

  it("returns nothing when the feed cannot be fetched", async () => {
    const source = new RssSource({
      name: "techcrunch",
      feedUrl: "https://feed.test/tc",
      fetchText: async () => null,
    });
    expect(await source.fetchNew(since)).toEqual([]);
  });
});

describe("feed list", () => {
  it("names each source after its host", () => {
    expect(sourceNameFromUrl("https://techcrunch.com/category/venture/feed/")).toBe(
      "techcrunch.com",
    );
    const sources = createRssSources(
      ["https://a.com/feed", "https://www.b.com/feed"],
      async () => null,
    );
    expect(sources.map((s) => s.name)).toEqual(["a.com", "b.com"]);
  });
});
