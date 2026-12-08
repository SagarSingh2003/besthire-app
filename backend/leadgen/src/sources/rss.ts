// RSS-backed Source: reads an env-configured feed list, one Source per feed.

import { parseFeed } from "./rss-parse.js";
import type { FundingItem, Source } from "./types.js";

export interface RssSourceOptions {
  name: string;
  feedUrl: string;
  fetchText: (url: string) => Promise<string | null>;
}

export class RssSource implements Source {
  readonly name: string;
  private readonly feedUrl: string;
  private readonly fetchText: (url: string) => Promise<string | null>;

  constructor(options: RssSourceOptions) {
    this.name = options.name;
    this.feedUrl = options.feedUrl;
    this.fetchText = options.fetchText;
  }

  async fetchNew(since: Date): Promise<FundingItem[]> {
    const xml = await this.fetchText(this.feedUrl);
    if (!xml) return [];
    return parseFeed(xml)
      .filter((entry) => !entry.publishedAt || entry.publishedAt > since)
      .map((entry) => ({
        source: this.name,
        title: entry.title,
        url: entry.link,
        ...(entry.publishedAt ? { publishedAt: entry.publishedAt } : {}),
        ...(entry.summary ? { summary: entry.summary } : {}),
      }));
  }
}

/** Feed URL -> stable source name (its host, e.g. "techcrunch.com"). */
export function sourceNameFromUrl(feedUrl: string): string {
  try {
    return new URL(feedUrl).hostname.replace(/^www\./, "");
  } catch {
    return feedUrl;
  }
}

/** One source per feed URL; appending a URL to RSS_FEEDS adds a source. */
export function createRssSources(
  feedUrls: string[],
  fetchText: (url: string) => Promise<string | null>,
): RssSource[] {
  return feedUrls.map(
    (feedUrl) => new RssSource({ name: sourceNameFromUrl(feedUrl), feedUrl, fetchText }),
  );
}
