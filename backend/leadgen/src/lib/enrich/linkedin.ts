// Company LinkedIn URLs. We only ever READ links out of pages we already
// fetched - linkedin.com itself is NEVER fetched.

import { extractLinks } from "../../sources/html-text.js";
import { nameToken } from "../email/patterns.js";

const COMPANY_PATH = /^\/company\/([^/]+)/i;
const IGNORED_PATHS = /^\/(in|school|jobs|posts|showcase|education|groups)\//i;

/** Normalizes any linkedin URL to https://www.linkedin.com/company/<slug>. */
export function normalizeLinkedInCompanyUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.startsWith("http") ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (host !== "linkedin.com" && !host.endsWith(".linkedin.com")) return null;
  if (IGNORED_PATHS.test(url.pathname)) return null;

  const match = url.pathname.match(COMPANY_PATH);
  const slug = match?.[1] ? decodeURIComponent(match[1]).replace(/\/+$/, "") : "";
  return slug ? `https://www.linkedin.com/company/${slug}` : null;
}

/** First company LinkedIn link found in the HTML (article or company page). */
export function findLinkedInCompanyUrl(html: string, baseUrl: string): string | null {
  for (const link of extractLinks(html, baseUrl)) {
    const normalized = normalizeLinkedInCompanyUrl(link.url);
    if (normalized) return normalized;
  }
  // Fallback for hrefs extractLinks could not resolve.
  for (const match of html.matchAll(/https?:\/\/(?:[a-z]+\.)?linkedin\.com\/[^"'\s<>]+/gi)) {
    const normalized = normalizeLinkedInCompanyUrl(match[0]);
    if (normalized) return normalized;
  }
  return null;
}

/**
 * True when a LinkedIn company slug looks like the company ("comifyofficial"
 * for Comify). Used for links found on the *article* page, whose LinkedIn
 * links usually belong to the publication.
 */
export function linkedInMatchesCompany(url: string, company: string): boolean {
  const slug = (url.match(/\/company\/([^/]+)/i)?.[1] ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
  if (!slug) return false;
  const tokens = company
    .split(/\s+/)
    .map(nameToken)
    .filter((token) => token.length >= 3);
  return tokens.some((token) => slug.includes(token));
}
