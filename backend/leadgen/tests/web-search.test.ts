import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  decodeDuckDuckGoHref,
  DuckDuckGoSearch,
  mineFounders,
  parseDuckDuckGoHtml,
} from "../src/lib/search/web-search.js";

const fixture = readFileSync(new URL("./fixtures/search/ddg.html", import.meta.url), "utf8");

describe("DuckDuckGo HTML parsing", () => {
  it("decodes redirect links", () => {
    expect(
      decodeDuckDuckGoHref("//duckduckgo.com/l/?uddg=https%3A%2F%2Facme.com%2Fabout&rut=x"),
    ).toBe("https://acme.com/about");
    expect(decodeDuckDuckGoHref("https://plain.example/x")).toBe("https://plain.example/x");
    expect(decodeDuckDuckGoHref("//duckduckgo.com/l/?rut=x")).toBeNull();
  });

  it("parses titles, targets and snippets", () => {
    const results = parseDuckDuckGoHtml(fixture);
    expect(results).toHaveLength(3);
    expect(results[0]).toMatchObject({
      title: "Acme AI raises $12M Series A",
      url: "https://techcrunch.com/acme-ai",
    });
    expect(results[0]?.snippet).toContain("co-founder Jane Doe");
    expect(results[2]?.url).toBe("https://example.com/nvidia");
  });

  it("reports the anti-bot challenge as an error", () => {
    expect(() => parseDuckDuckGoHtml("<div class='anomaly-modal'>Unfortunately, bots use DuckDuckGo too.</div>")).toThrow(/blocked/i);
  });

  it("fetches the HTML endpoint", async () => {
    let seen = "";
    const search = new DuckDuckGoSearch({
      fetchImpl: async (input) => {
        seen = String(input);
        return new Response(fixture, { status: 200 });
      },
    });
    const results = await search.search("acme founder");
    expect(seen).toContain("html.duckduckgo.com");
    expect(seen).toContain("q=acme+founder");
    expect(results).toHaveLength(3);
  });
});

describe("mineFounders", () => {
  const results = [
    {
      title: "Acme AI raises $12M",
      url: "https://techcrunch.com/acme-ai",
      snippet: "Acme AI co-founder Jane Doe said the round funds hiring.",
    },
    {
      title: "Acme leadership",
      url: "https://entrackr.com/acme",
      snippet: "CEO Jane Doe leads Acme.",
    },
    {
      title: "NVIDIA CEO Jensen Huang",
      url: "https://example.com/nvidia",
      snippet: "Jensen Huang is NVIDIA's CEO.",
    },
  ];

  it("keeps names backed by at least two company-related results", () => {
    const founders = mineFounders(results, "Acme AI");
    expect(founders.map((f) => f.name)).toEqual(["Jane Doe"]);
    expect(founders[0]?.sources).toBe(2);
  });

  it("drops a name seen in only one result", () => {
    expect(mineFounders(results.slice(0, 1), "Acme AI")).toEqual([]);
  });

  it("ignores results that are not about the company", () => {
    expect(mineFounders([results[2]!], "Acme AI")).toEqual([]);
  });
});
