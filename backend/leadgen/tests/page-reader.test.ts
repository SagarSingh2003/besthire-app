import { describe, expect, it } from "vitest";
import { FirecrawlPageReader, HttpPageReader } from "../src/lib/crawl/page-reader.js";
import { FirecrawlScraper } from "../src/lib/search/firecrawl.js";

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

describe("page readers", () => {
  it("FirecrawlPageReader maps scraped markdown, links and title", async () => {
    const scraper = new FirecrawlScraper({
      apiKey: "k",
      fetchImpl: async () =>
        json({
          success: true,
          data: {
            markdown: "See https://acme.com/x",
            links: ["https://linkedin.com/company/acme"],
            metadata: { title: "T" },
          },
        }),
    });
    const page = await new FirecrawlPageReader(scraper).read("https://acme.com");
    expect(page).toMatchObject({ provider: "firecrawl", title: "T", text: "See https://acme.com/x" });
    expect(page?.links).toEqual(["https://linkedin.com/company/acme", "https://acme.com/x"]);
  });

  it("HttpPageReader returns text, raw HTML and links", async () => {
    const http = {
      get: async () => ({
        status: 200,
        body: `<p>Hi</p><a href="https://acme.com/about">About</a>`,
      }),
    };
    const page = await new HttpPageReader(http).read("https://acme.com");
    expect(page).toMatchObject({ provider: "http", text: "Hi\nAbout" });
    expect(page?.html).toContain("<p>Hi</p>");
    expect(page?.links).toEqual(["https://acme.com/about"]);

    const missing = await new HttpPageReader({ get: async () => ({ status: 404, body: "" }) }).read(
      "https://acme.com",
    );
    expect(missing).toBeNull();
  });
});
