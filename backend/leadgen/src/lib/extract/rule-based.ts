// Rule-based extraction: cheap, deterministic, and always tried first.

import type { Extraction, ExtractionInput } from "./types.js";

const FUNDING_WORDS =
  /\b(raises?|raised|raising|secures?|secured|closes?|closed|bags?|nabs?|lands?|funding|investment|round|seed|series\s+[a-e]|pre-seed|pre-series)\b/i;

const ROUND = /\b(pre-seed|seed|series\s+[a-e]|angel|bridge|pre-series\s+a)\b/i;

// "$10M", "$2.5 million", "₹10 Cr", "Rs 4 crore" (longer units first)
const AMOUNT =
  /(?:\$|₹|rs\.?|inr)\s?\d[\d,.]*\s?(?:million|billion|crore|lakh|mn|bn|cr|k|m|b|l)?/i;

const RAISE_VERBS =
  /\b(raises?|raised|secures?|secured|closes?|closed|bags?|nabs?|lands?|gets?|pulls?)\b/i;

const TITLE_NOISE = /^(exclusive|breaking|funding|startup|update)\b[\s:–-]*/i;

const FOUNDER_PHRASE =
  /(?:[Cc]o-?[Ff]ounders?|[Ff]ounders?)\s+((?:[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)(?:\s*(?:,|and|&)\s*(?:[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?))*)/g;

/** "Bengaluru-based Acme raises $5M" -> "Acme". */
export function extractCompanyFromTitle(title: string): string | null {
  const clean = title
    .replace(TITLE_NOISE, "")
    .replace(/^[\w\s]+-based\s+/i, "")
    .trim();

  // Only trust text before a raise verb: a headline without one is not a
  // company announcement, so its leading words are not a company name.
  if (RAISE_VERBS.test(clean)) {
    const beforeVerb = clean.split(RAISE_VERBS)[0]?.replace(/[,:-]\s*$/, "").trim();
    if (beforeVerb && beforeVerb.split(/\s+/).length <= 8) {
      return beforeVerb.replace(/^the\s+/i, "").trim() || null;
    }
  }

  // "Funding: Acme" style headlines.
  const afterColon = clean.match(/^([A-Z][\w&.'’ -]{1,60}?)\s*[:,]\s/);
  return afterColon?.[1]?.trim() ?? null;
}

/** Conservative founder mentions: only "founder(s) Jane Doe" phrasing. */
export function extractFounderMentions(text: string): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(FOUNDER_PHRASE)) {
    for (const name of (match[1] ?? "").split(/,|and|&/)) {
      const trimmed = name.trim();
      if (trimmed && !found.includes(trimmed)) found.push(trimmed);
    }
  }
  return found;
}

/** Rejects headline phrases that are not company names (roundups, lists, commentary). */
export function looksLikeCompanyName(name: string): boolean {
  if (!name) return false;
  if (name.split(/\s+/).length > 6) return false;
  return !/\b(companies|rounds?|roundup|this week|weekly|ipo|shares|files to|rollup)\b/i.test(
    name,
  );
}

export function ruleExtract(input: ExtractionInput): Extraction {
  const haystack = `${input.title}\n${input.text.slice(0, 600)}`;
  const rawCompany = extractCompanyFromTitle(input.title);
  const company = rawCompany && looksLikeCompanyName(rawCompany) ? rawCompany : null;
  const funding = FUNDING_WORDS.test(haystack);

  return {
    isFundingNews: Boolean(company && funding),
    company,
    round: haystack.match(ROUND)?.[0]?.toLowerCase() ?? null,
    amount: haystack.match(AMOUNT)?.[0]?.trim() ?? null,
    mentionedFounders: extractFounderMentions(input.text),
    source: "rules",
  };
}
