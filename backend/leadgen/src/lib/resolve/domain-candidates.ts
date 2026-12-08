// Candidate company domains taken from the funding article's links.

import { extractLinks } from "../../sources/html-text.js";
import { companyTokens, isKnownNonCompanyHost } from "../discover/wrong-page.js";

export interface CandidateDomain {
  host: string;
  from: string;
  /** 2 = host/anchor mentions the company, 1 = plain outbound link. */
  score: number;
}

function safeHost(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Domains linked from the article, excluding the article's own host, social
 * networks, news sites and job boards. Best candidates first.
 */
export function domainsFromArticle(
  html: string,
  articleUrl: string,
  companyName: string,
): CandidateDomain[] {
  const articleHost = safeHost(articleUrl);
  const tokens = companyTokens(companyName);
  const byHost = new Map<string, CandidateDomain>();

  for (const link of extractLinks(html, articleUrl)) {
    const host = safeHost(link.url);
    if (!host || host === articleHost) continue;
    if (isKnownNonCompanyHost(link.url)) continue;

    const anchor = link.anchor.toLowerCase();
    const score = tokens.some((token) => host.includes(token) || anchor.includes(token))
      ? 2
      : 1;
    const existing = byHost.get(host);
    if (!existing || score > existing.score) {
      byHost.set(host, { host, from: link.url, score });
    }
  }

  return [...byHost.values()].sort((a, b) => b.score - a.score);
}

const STOP_WORDS = new Set(["the", "and", "for", "with", "of", "a", "an"]);

/**
 * Last-resort candidates built from the company name, used after article links
 * and the search provider. Combined stem first (isomorphiclabs.com), then the
 * single distinctive word (hesper.ai).
 */
export function guessedDomainCandidates(companyName: string): CandidateDomain[] {
  const tokens = companyName
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 3 && !STOP_WORDS.has(token));
  const first = tokens[0];
  if (!first) return [];
  const second = tokens[1];
  const order: string[] = [];
  if (second) order.push(`${first}${second}.com`, `${first}-${second}.com`);
  order.push(`${first}.com`, `${first}.ai`, `${first}.io`, `${first}.co`);
  if (second) order.push(`${first}${second}.ai`, `${first}${second}.io`);

  return [...new Set(order)].slice(0, 8).map((host) => ({
    host,
    from: `https://${host}/`,
    score: 0,
  }));
}
