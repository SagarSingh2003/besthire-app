// Homepage verification: the page title/meta must mention the company before
// a domain is trusted.

import { decodeHtmlEntities } from "../../sources/html-text.js";

export interface HomepageMeta {
  title: string;
  meta: string[];
}

const META_NAMES = new Set(["description", "og:title", "og:site_name", "twitter:title"]);

/** Title plus the description/site-name style meta tags. */
export function parseHomepageMeta(html: string): HomepageMeta {
  const title = decodeHtmlEntities(
    (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "").replace(/<[^>]+>/g, " "),
  )
    .replace(/\s+/g, " ")
    .trim();

  const meta: string[] = [];
  for (const match of html.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = match[0];
    const name = (tag.match(/(?:name|property)=["']([^"']+)["']/i)?.[1] ?? "").toLowerCase();
    const content = tag.match(/content=["']([^"']*)["']/i)?.[1] ?? "";
    if (content && META_NAMES.has(name)) meta.push(decodeHtmlEntities(content));
  }
  return { title, meta };
}

const normalize = (value: string) =>
  value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const STOP_WORDS = new Set([
  "the",
  "a",
  "an",
  "and",
  "or",
  "of",
  "for",
  "to",
  "in",
  "on",
  "at",
  "by",
  "with",
]);

/** Company words that actually identify it ("The Sweet Change" -> sweet, change). */
export function significantTokens(company: string): string[] {
  return normalize(company)
    .split(" ")
    .filter((token) => token.length >= 3 && !STOP_WORDS.has(token));
}

/**
 * True when the title/meta mentions the company. The full name or the most
 * distinctive (longest) word must appear: "Acme AI" matches "Acme - compliance",
 * but "The Sweet Change" no longer matches any page that merely says "the".
 */
export function homepageMentionsCompany(company: string, info: HomepageMeta): boolean {
  const haystack = normalize(`${info.title} ${info.meta.join(" ")}`);
  if (!haystack) return false;
  const full = normalize(company);
  if (full && haystack.includes(full)) return true;
  const tokens = significantTokens(company);
  if (tokens.length === 0) return false;
  const longest = tokens.reduce((best, token) => (token.length > best.length ? token : best));
  return haystack.includes(longest);
}
