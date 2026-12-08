// Brave Search API (https://api.search.brave.com) - official keyed web search.
// Preferred over the DuckDuckGo HTML provider whenever BRAVE_SEARCH_API_KEY is set.

import { htmlToText } from "../../sources/html-text.js";
import type { SearchProvider } from "../resolve/search-provider.js";
import type { SearchResult, WebSearchProvider } from "./web-search.js";

export interface BraveSearchOptions {
  apiKey?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  endpoint?: string;
  count?: number;
}

interface BraveResponse {
  web?: {
    results?: Array<{ title?: string; url?: string; description?: string }>;
  };
}

export class BraveSearch implements WebSearchProvider {
  readonly name = "brave";
  private readonly apiKey?: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly endpoint: string;
  private readonly count: number;

  constructor(options: BraveSearchOptions = {}) {
    this.apiKey = options.apiKey;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 15_000;
    this.endpoint = options.endpoint ?? "https://api.search.brave.com/res/v1/web/search";
    this.count = options.count ?? 10;
  }

  get enabled(): boolean {
    return Boolean(this.apiKey);
  }

  async search(query: string): Promise<SearchResult[]> {
    const apiKey = this.apiKey;
    if (!apiKey) throw new Error("brave search is not configured (BRAVE_SEARCH_API_KEY)");

    const url = new URL(this.endpoint);
    url.searchParams.set("q", query);
    url.searchParams.set("count", String(this.count));

    const response = await this.fetchImpl(url, {
      headers: {
        accept: "application/json",
        "x-subscription-token": apiKey,
      },
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) throw new Error(`brave search HTTP ${response.status}`);

    const data = (await response.json()) as BraveResponse;
    return (data.web?.results ?? []).flatMap((result) =>
      result.url
        ? [
            {
              title: htmlToText(result.title ?? ""),
              url: result.url,
              snippet: htmlToText(result.description ?? ""),
            },
          ]
        : [],
    );
  }
}

/** Reuses Brave for domain discovery (resolve-domain expects URLs). */
export function asDomainSearchProvider(search: WebSearchProvider): SearchProvider {
  return {
    name: search.name,
    search: async (query) => (await search.search(query)).map((result) => result.url),
  };
}
