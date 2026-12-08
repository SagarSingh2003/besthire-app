// Firecrawl Search API (https://api.firecrawl.dev) - keyed web search with an
// official API. Preferred over Brave/DuckDuckGo whenever FIRECRAWL_API_KEY is set.

import { htmlToText } from "../../sources/html-text.js";
import type { SearchResult, WebSearchProvider } from "./web-search.js";

export interface FirecrawlSearchOptions {
  apiKey?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** /v2/search by default; override for a pinned API version. */
  endpoint?: string;
  limit?: number;
}

interface FirecrawlItem {
  title?: string;
  url?: string;
  description?: string;
}

/** v1 returns data: [...]; v2 returns data: { web: [...], news: [...] }. */
export interface FirecrawlResponse {
  success?: boolean;
  error?: string;
  data?: FirecrawlItem[] | { web?: FirecrawlItem[]; news?: FirecrawlItem[] };
}

export function parseFirecrawlResults(data: FirecrawlResponse): SearchResult[] {
  const raw = Array.isArray(data.data)
    ? data.data
    : [...(data.data?.web ?? []), ...(data.data?.news ?? [])];
  return raw.flatMap((item) =>
    item.url
      ? [
          {
            title: htmlToText(item.title ?? ""),
            url: item.url,
            snippet: htmlToText(item.description ?? ""),
          },
        ]
      : [],
  );
}

export class FirecrawlSearch implements WebSearchProvider {  readonly name = "firecrawl";
  private readonly apiKey?: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly endpoint: string;
  private readonly limit: number;

  constructor(options: FirecrawlSearchOptions = {}) {
    this.apiKey = options.apiKey;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 15_000;
    this.endpoint = options.endpoint ?? "https://api.firecrawl.dev/v2/search";
    this.limit = options.limit ?? 10;
  }

  get enabled(): boolean {
    return Boolean(this.apiKey);
  }

  async search(query: string): Promise<SearchResult[]> {
    const apiKey = this.apiKey;
    if (!apiKey) throw new Error("firecrawl search is not configured (FIRECRAWL_API_KEY)");

    const response = await this.fetchImpl(this.endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ query, limit: this.limit }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) throw new Error(`firecrawl search HTTP ${response.status}`);

    const data = (await response.json()) as FirecrawlResponse;
    if (data.success === false) {
      throw new Error(`firecrawl search failed: ${data.error ?? "unknown error"}`);
    }
    return parseFirecrawlResults(data);
  }
}

// --- Scrape ------------------------------------------------------------------

export interface FirecrawlPage {
  url: string;
  markdown: string;
  title: string | null;
  links: string[];
}

export interface FirecrawlScraperOptions {
  apiKey?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  endpoint?: string;
  /** After a 429/402 (rate limit or credits) no calls are made for this long. */
  cooldownMs?: number;
  /** In-process cache lifetime for scraped pages. */
  cacheTtlMs?: number;
  now?: () => number;
}

interface FirecrawlScrapeResponse {
  success?: boolean;
  error?: string;
  data?: {
    markdown?: string;
    links?: string[];
    metadata?: { title?: string; sourceURL?: string; statusCode?: number };
  };
}

/**
 * Firecrawl /scrape: renders JS pages and returns clean markdown + links.
 * Returns null (never throws) when unavailable, so callers can fall back to
 * the plain HTTP crawler. A 429/402 opens a cooldown to protect credits.
 */
export class FirecrawlScraper {
  readonly name = "firecrawl";
  private readonly apiKey?: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly endpoint: string;
  private readonly cooldownMs: number;
  private readonly cacheTtlMs: number;
  private readonly now: () => number;
  private readonly cache = new Map<string, { page: FirecrawlPage; expiresAt: number }>();
  private openUntil = 0;

  constructor(options: FirecrawlScraperOptions = {}) {
    this.apiKey = options.apiKey;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.endpoint = options.endpoint ?? "https://api.firecrawl.dev/v2/scrape";
    this.cooldownMs = options.cooldownMs ?? 15 * 60 * 1000;
    this.cacheTtlMs = options.cacheTtlMs ?? 7 * 24 * 60 * 60 * 1000;
    this.now = options.now ?? Date.now;
  }

  get enabled(): boolean {
    return Boolean(this.apiKey);
  }

  isCoolingDown(): boolean {
    return this.openUntil > this.now();
  }

  async scrape(url: string): Promise<FirecrawlPage | null> {
    const apiKey = this.apiKey;
    if (!apiKey) return null;

    const cached = this.cache.get(url);
    if (cached && cached.expiresAt > this.now()) return cached.page;
    if (this.isCoolingDown()) return null;

    try {
      const response = await this.fetchImpl(this.endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({ url, formats: ["markdown", "links"], onlyMainContent: true }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });

      if (response.status === 429 || response.status === 402) {
        this.openUntil = this.now() + this.cooldownMs;
        return null;
      }
      if (!response.ok) return null;

      const data = (await response.json()) as FirecrawlScrapeResponse;
      if (data.success === false) return null;
      const markdown = data.data?.markdown ?? "";
      if (!markdown.trim()) return null;

      const page: FirecrawlPage = {
        url,
        markdown,
        title: data.data?.metadata?.title ?? null,
        links: data.data?.links ?? [],
      };
      this.cache.set(url, { page, expiresAt: this.now() + this.cacheTtlMs });
      return page;
    } catch {
      return null;
    }
  }
}
