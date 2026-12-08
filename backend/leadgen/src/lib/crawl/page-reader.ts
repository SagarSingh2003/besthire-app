// Page reading abstraction: Firecrawl (rendered markdown) first, plain HTTP
// as fallback. Both return text, links and optional raw HTML.

import { extractLinks, extractUrls, htmlToText } from "../../sources/html-text.js";
import type { HttpGetter } from "../resolve/resolve.js";
import type { FirecrawlScraper } from "../search/firecrawl.js";

export interface ReadPage {
  url: string;
  text: string;
  html?: string;
  links: string[];
  title?: string | null;
  provider: "firecrawl" | "http";
}

export interface PageReader {
  read(url: string): Promise<ReadPage | null>;
}

/** Rendered pages through Firecrawl /scrape. */
export class FirecrawlPageReader implements PageReader {
  constructor(private readonly scraper: FirecrawlScraper) {}

  async read(url: string): Promise<ReadPage | null> {
    const page = await this.scraper.scrape(url);
    if (!page) return null;
    return {
      url: page.url,
      text: page.markdown,
      links: [...page.links, ...extractUrls(page.markdown)],
      title: page.title,
      provider: "firecrawl",
    };
  }
}

/** Static HTML pages through the shared HTTP client. */
export class HttpPageReader implements PageReader {
  constructor(private readonly http: HttpGetter) {}

  async read(url: string): Promise<ReadPage | null> {
    const response = await this.http.get(url);
    if (response.status < 200 || response.status >= 400 || !response.body) return null;
    return {
      url,
      text: htmlToText(response.body),
      html: response.body,
      links: extractLinks(response.body, url).map((link) => link.url),
      provider: "http",
    };
  }
}
