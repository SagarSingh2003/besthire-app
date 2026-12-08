// Minimal RSS 2.0 / Atom parser: enough for funding feeds, no XML dependency.

import { decodeHtmlEntities, htmlToText } from "./html-text.js";

export interface FeedEntry {
  title: string;
  link: string;
  publishedAt?: Date;
  summary?: string;
}

function unwrapCdata(value: string): string {
  const match = value.match(/^<!\[CDATA\[([\s\S]*?)\]\]>$/);
  return (match?.[1] ?? value).trim();
}

function tagContent(block: string, names: string[]): string | undefined {
  for (const name of names) {
    const regex = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i");
    const match = block.match(regex);
    if (match?.[1] !== undefined) {
      const value = unwrapCdata(match[1]);
      if (value) return decodeHtmlEntities(value);
    }
  }
  return undefined;
}

/** Atom links are attributes: <link rel="alternate" href="..."/>. */
function atomLink(block: string): string | undefined {
  for (const match of block.matchAll(/<link\b([^>]*)\/?>/gi)) {
    const attrs = match[1] ?? "";
    const href = attrs.match(/href=["']([^"']+)["']/i)?.[1];
    const rel = attrs.match(/rel=["']([^"']+)["']/i)?.[1];
    if (href && (!rel || rel === "alternate")) return href;
  }
  return undefined;
}

function toDate(value: string | undefined): Date | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function isHttpUrl(value: string): boolean {
  return /^https?:\/\//i.test(value);
}

export function parseFeed(xml: string): FeedEntry[] {
  const entries: FeedEntry[] = [];
  for (const match of xml.matchAll(/<(item|entry)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
    const block = match[2] ?? "";
    const title = htmlToText(tagContent(block, ["title"]) ?? "");
    const linkText = tagContent(block, ["link"]);
    const guid = tagContent(block, ["guid", "id"]);
    const link =
      (linkText && isHttpUrl(linkText) ? linkText : undefined) ??
      atomLink(block) ??
      (guid && isHttpUrl(guid) ? guid : undefined);
    if (!title || !link) continue;

    const publishedAt = toDate(
      tagContent(block, ["pubDate", "published", "updated", "dc:date"]),
    );
    const summary = tagContent(block, ["description", "summary", "content:encoded", "content"]);

    entries.push({
      title,
      link,
      ...(publishedAt ? { publishedAt } : {}),
      ...(summary ? { summary } : {}),
    });
  }
  return entries;
}
