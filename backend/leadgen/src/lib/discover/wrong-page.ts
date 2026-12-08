// "wrong_page" = an article or job-board URL is being used as a company site.
// Known hosts are skipped by rule first; the optional model labels the rest.

import { extractLinks, extractUrls } from "../../sources/html-text.js";

export type PageLabel = "company" | "wrong_page";

/** Hosts that are never a company's own site. */
const KNOWN_NON_COMPANY_HOSTS = [
  "linkedin.com",
  "twitter.com",
  "x.com",
  "facebook.com",
  "instagram.com",
  "threads.net",
  "reddit.com",
  "crunchbase.com",
  "techcrunch.com",
  "entrackr.com",
  "inc42.com",
  "medium.com",
  "substack.com",
  "ycombinator.com",
  "wellfound.com",
  "angel.co",
  "indeed.com",
  "glassdoor.com",
  "naukri.com",
  "github.com",
  "producthunt.com",
  "wikipedia.org",
  "youtube.com",
  "google.com",
  "whatsapp.com",
  "gettyimages.com",
  "mstdn.social",
  "t.me",
  "telegram.me",
  "bit.ly",
  "linktr.ee",
  "apple.com",
  "spotify.com",
  "shutterstock.com",
  "istockphoto.com",
  "unsplash.com",
];

const JOB_PATH = /\/(jobs?|careers?|job-boards?|positions?|openings?)(\/|$)/i;

export function isKnownNonCompanyHost(url: string): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return false;
  }
  return KNOWN_NON_COMPANY_HOSTS.some((bad) => host === bad || host.endsWith(`.${bad}`));
}

/** Rule verdict, or null when only a model can tell. */
export function classifyPageByRule(url: string, articleUrl?: string): PageLabel | null {
  try {
    if (articleUrl) {
      const a = new URL(url);
      const b = new URL(articleUrl);
      if (a.hostname === b.hostname && a.pathname.replace(/\/$/, "") === b.pathname.replace(/\/$/, "")) {
        return "wrong_page";
      }
    }
    if (isKnownNonCompanyHost(url)) return "wrong_page";
    if (JOB_PATH.test(new URL(url).pathname)) return "wrong_page";
  } catch {
    return null;
  }
  return null;
}

export interface PageClassifier {
  classify(input: { url: string; articleUrl: string; company: string }): Promise<PageLabel>;
}

export interface ClassifyPageDeps {
  classifier?: PageClassifier;
}

/**
 * Applies the rules, then the model when the rules are inconclusive.
 * Without a model an unknown page is treated as the company's site.
 */
export async function classifyPage(
  input: { url: string; articleUrl: string; company: string },
  deps: ClassifyPageDeps = {},
): Promise<PageLabel> {
  const ruled = classifyPageByRule(input.url, input.articleUrl);
  if (ruled) return ruled;
  if (deps.classifier) {
    try {
      return await deps.classifier.classify(input);
    } catch {
      return "company"; // classifier failure never blocks the pipeline
    }
  }
  return "company";
}

const normalize = (value: string) =>
  value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Meaningful company words, longest first ("Acme AI" -> ["acme", "ai"]). */
export function companyTokens(company: string): string[] {
  return normalize(company)
    .split(" ")
    .filter((token) => token.length >= 3)
    .sort((a, b) => b.length - a.length);
}

/**
 * The URL most likely to be treated as the company's site: a link whose anchor
 * is the company name, else a link whose host contains the company's name.
 */
export function pickCandidateSiteUrl(
  company: string,
  html: string,
  articleUrl: string,
): string | null {
  const tokens = companyTokens(company);
  if (tokens.length === 0) return null;
  const primary = tokens[0] ?? "";

  const links = extractLinks(html, articleUrl);
  const anchorMatch = links.find((link) => {
    const anchor = normalize(link.anchor);
    return tokens.some((token) => anchor === token || anchor.split(" ").includes(token));
  });
  if (anchorMatch) return anchorMatch.url;

  const all = [...links.map((l) => l.url), ...extractUrls(html)];
  const hostMatch = all.find((url) => {
    try {
      return new URL(url).hostname.toLowerCase().includes(primary);
    } catch {
      return false;
    }
  });
  return hostMatch ?? null;
}
