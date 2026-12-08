// Pluggable domain search. "none" = rely on article links only; "google-cse"
// is enabled by env keys (DOMAIN_SEARCH_PROVIDER + GOOGLE_CSE_*).

export interface SearchProvider {
  readonly name: string;
  /** Returns result URLs for a query. */
  search(query: string): Promise<string[]>;
}

export interface GoogleCseOptions {
  apiKey: string;
  cx: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  endpoint?: string;
}

export class GoogleCseProvider implements SearchProvider {
  readonly name = "google-cse";
  private readonly options: GoogleCseOptions;

  constructor(options: GoogleCseOptions) {
    this.options = options;
  }

  async search(query: string): Promise<string[]> {
    const url = new URL(this.options.endpoint ?? "https://www.googleapis.com/customsearch/v1");
    url.searchParams.set("key", this.options.apiKey);
    url.searchParams.set("cx", this.options.cx);
    url.searchParams.set("q", query);
    url.searchParams.set("num", "10");

    const response = await (this.options.fetchImpl ?? fetch)(url, {
      signal: AbortSignal.timeout(this.options.timeoutMs ?? 15_000),
    });
    if (!response.ok) throw new Error(`search provider HTTP ${response.status}`);
    const data = (await response.json()) as { items?: Array<{ link?: string }> };
    return (data.items ?? [])
      .map((item) => item.link)
      .filter((link): link is string => Boolean(link));
  }
}

/** Builds the configured provider, or null when domain search is off. */
export function createSearchProvider(config: {
  DOMAIN_SEARCH_PROVIDER: "none" | "google-cse";
  GOOGLE_CSE_API_KEY?: string | undefined;
  GOOGLE_CSE_CX?: string | undefined;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): SearchProvider | null {
  if (
    config.DOMAIN_SEARCH_PROVIDER === "google-cse" &&
    config.GOOGLE_CSE_API_KEY &&
    config.GOOGLE_CSE_CX
  ) {
    return new GoogleCseProvider({
      apiKey: config.GOOGLE_CSE_API_KEY,
      cx: config.GOOGLE_CSE_CX,
      ...(config.fetchImpl ? { fetchImpl: config.fetchImpl } : {}),
      ...(config.timeoutMs ? { timeoutMs: config.timeoutMs } : {}),
    });
  }
  return null;
}
