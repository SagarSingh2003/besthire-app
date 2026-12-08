// Web search for founder names: a keyless DuckDuckGo HTML provider plus the
// mining rules that turn result snippets into verified-looking founders.
//
// DuckDuckGo has no official search API; html.duckduckgo.com may answer with an
// anti-bot challenge. That is a normal failure: the caller keeps whatever the
// site/article already produced.

import { htmlToText } from "../../sources/html-text.js";
import { looksLikePersonName } from "../enrich/founders.js";

export interface SearchResult {
  title: string;
  url: string;
  snippet: string;
}

export interface WebSearchProvider {
  readonly name: string;
  search(query: string): Promise<SearchResult[]>;
}

export interface DuckDuckGoOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  endpoint?: string;
  userAgent?: string;
}

const BROWSER_UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

/** `//duckduckgo.com/l/?uddg=<encoded target>` -> the real target URL. */
export function decodeDuckDuckGoHref(href: string): string | null {
  try {
    const url = new URL(href, "https://duckduckgo.com");
    const target = url.searchParams.get("uddg");
    if (target) return decodeURIComponent(target);
    if (url.hostname.endsWith("duckduckgo.com")) return null;
    return url.toString();
  } catch {
    return null;
  }
}

/** Parses organic results out of the DuckDuckGo HTML page. */
export function parseDuckDuckGoHtml(html: string): SearchResult[] {
  if (/anomaly-modal|bots use DuckDuckGo/i.test(html)) {
    throw new Error("duckduckgo blocked the request (anti-bot challenge)");
  }
  const titles = [...html.matchAll(/<a\b[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)];
  const snippets = [...html.matchAll(/<a\b[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/gi)];

  const results: SearchResult[] = [];
  titles.forEach((match, index) => {
    const url = decodeDuckDuckGoHref(match[1] ?? "");
    const title = htmlToText(match[2] ?? "");
    if (!url || !title) return;
    results.push({
      title,
      url,
      snippet: htmlToText(snippets[index]?.[1] ?? ""),
    });
  });
  return results;
}

export class DuckDuckGoSearch implements WebSearchProvider {
  readonly name = "duckduckgo";
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly endpoint: string;
  private readonly userAgent: string;

  constructor(options: DuckDuckGoOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 15_000;
    this.endpoint = options.endpoint ?? "https://html.duckduckgo.com/html/";
    this.userAgent = options.userAgent ?? BROWSER_UA;
  }

  async search(query: string): Promise<SearchResult[]> {
    const url = new URL(this.endpoint);
    url.searchParams.set("q", query);
    const response = await this.fetchImpl(url, {
      headers: { "user-agent": this.userAgent, accept: "text/html" },
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) throw new Error(`duckduckgo HTTP ${response.status}`);
    return parseDuckDuckGoHtml(await response.text());
  }
}

export interface MinedFounder {
  name: string;
  title: string;
  evidence: string;
  /** Independent results that supported this name. */
  sources: number;
}

const TITLE_WORDS = "(co-?founders?|founders?|CEO|CTO)";
const NAME = "((?:[A-Z][a-z]+ ){1,2}[A-Z][a-z]+)";

/**
 * Mines founder names from search results. A name is kept only when it appears
 * in at least two independent results that are about the company.
 */
export function mineFounders(results: SearchResult[], company: string): MinedFounder[] {
  const token = company
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/[^a-z0-9]+/)
    .filter((part) => part.length >= 3)
    .sort((a, b) => b.length - a.length)[0];
  if (!token) return [];

  const seen = new Map<string, { title: string; evidence: string; urls: Set<string> }>();
  for (const result of results) {
    const haystack = `${result.title} ${result.snippet}`.toLowerCase();
    if (!haystack.includes(token)) continue;
    const text = `${result.title}. ${result.snippet}`;

    const patterns = [
      new RegExp(`${NAME}\\s*(?:,|is|the|, the)?\\s*${TITLE_WORDS}\\b`, "g"),
      new RegExp(`\\b${TITLE_WORDS}\\s+(?:of\\s+)?${NAME}`, "g"),
    ];
    for (const pattern of patterns) {
      for (const match of text.matchAll(pattern)) {
        const titleFirst = /^(co-?founders?|founders?|CEO|CTO)$/i.test(match[1] ?? "");
        const name = (titleFirst ? match[2] : match[1]) ?? "";
        const title = (titleFirst ? match[1] : match[2]) ?? "founder";
        if (!looksLikePersonName(name)) continue;
        const key = name.toLowerCase();
        const entry = seen.get(key) ?? { title, evidence: result.snippet || result.title, urls: new Set<string>() };
        entry.urls.add(result.url);
        seen.set(key, entry);
      }
    }
  }

  return [...seen.entries()]
    .filter(([, entry]) => entry.urls.size >= 2)
    .map(([name, entry]) => ({
      name: name.replace(/\b[a-z]/g, (c) => c.toUpperCase()),
      title: entry.title,
      evidence: entry.evidence,
      sources: entry.urls.size,
    }));
}
