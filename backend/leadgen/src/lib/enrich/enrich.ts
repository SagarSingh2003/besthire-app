// enrich-company worker: crawl the company site (team/leadership first),
// extract LinkedIn, founders and emails, apply company-level filters, then
// persist founders and enqueue email guessing for each of them.

import { getDomain } from "tldts";
import { decodeHtmlEntities, extractLinks, htmlToText } from "../../sources/html-text.js";
import { isEmailAtDomain } from "../email/patterns.js";
import type { FoundersLlmExtraction } from "../extract/llm.js";
import type { PageReader } from "../crawl/page-reader.js";
import { traceDecision, traced } from "../stage6/trace.js";
import type { SkipReason, Stage6Store } from "../stage6/store.js";
import type { HttpGetter } from "../resolve/resolve.js";
import { classifyAddress, extractEmails, isPatternEvidence } from "./emails.js";
import { evaluateCompanyFilters } from "./filters.js";
import { foundersFromArticle, splitFounderName, verifyFounders, type FounderCandidate } from "./founders.js";
import { findLinkedInCompanyUrl, linkedInMatchesCompany, normalizeLinkedInCompanyUrl } from "./linkedin.js";
import { inferSitePattern } from "./pattern.js";
import { mineFounders } from "../search/web-search.js";
import type { WebSearchProvider } from "../search/web-search.js";

export interface FoundersLlm {
  enabled: boolean;
  extractFounders(input: { company: string; text: string }): Promise<FoundersLlmExtraction>;
}

/** Meta description / og:description of a page, as a short company blurb. */
function metaDescription(html: string): string | null {
  for (const match of html.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = match[0];
    const name = (tag.match(/(?:name|property)=["']([^"']+)["']/i)?.[1] ?? "").toLowerCase();
    if (name !== "description" && name !== "og:description") continue;
    const content = tag.match(/content=["']([^"']*)["']/i)?.[1] ?? "";
    const text = decodeHtmlEntities(content).replace(/\s+/g, " ").trim();
    if (text) return text.slice(0, 500);
  }
  return null;
}

export interface GuessEmailsPayload {
  firstName: string;
  lastName: string;
  domain: string;
  force?: boolean;
}

export interface EnrichDeps {
  store: Stage6Store;
  http: HttpGetter;
  llm?: FoundersLlm | null;
  enqueueGuessEmails: (payload: GuessEmailsPayload) => Promise<void>;
  /** Addresses/domains that must never be contacted. */
  suppression?: { isSuppressed(value: string): Promise<boolean> } | null;
  /** Optional keyless web search used when the site and article name nobody. */
  webSearch?: WebSearchProvider | null;
  /** Rendered-page reader (Firecrawl). Plain HTTP is the fallback. */
  pageReader?: PageReader | null;
  /** Max rendered pages per company (default 3). */
  maxScrapes?: number;
}

export interface EnrichOptions {
  includeLarge?: boolean;
  force?: boolean;
  isLastAttempt?: boolean;
}

export type EnrichOutcome =
  | { status: "enriched"; founders: number; emails: number; linkedinUrl: string | null }
  | { status: "skipped"; reason: SkipReason }
  | { status: "failed"; reason: string }
  | { status: "retry"; reason: string };

/** Team and leadership pages are read first, then about/contact/homepage. */
const CRAWL_PATHS = ["/team", "/leadership", "/about", "/contact", "/"] as const;
const MAX_PAGES = 8;

// Same-site links likely to name the founders, best first. Discovered from the
// pages we already fetched, so a team page at /company/team is still found.
const LINK_TIERS = [
  /\b(founders?|co-?founders?|team|people|leadership|who-we-are|about-us|our-story)\b/i,
  /\b(about|company|story|vision|mission)\b/i,
  /\bcontact\b/i,
] as const;
const SKIP_LINK = /\b(careers?|jobs?|blog|news|press|privacy|terms|legal)\b/i;

function linkTier(url: string): number {
  try {
    const path = new URL(url).pathname;
    const tier = LINK_TIERS.findIndex((rx) => rx.test(path));
    return tier === -1 ? LINK_TIERS.length : tier;
  } catch {
    return LINK_TIERS.length;
  }
}

// Text budgets per page for the founder LLM: the team page always reaches it,
// even when the homepage is long.
const TEAM_PAGE_BUDGET = 4_000;
const OTHER_PAGE_BUDGET = 1_500;
const FOUNDER_TEXT_MAX = 8_000;
const FOUNDER_WORD = /co-?founder|founder/i;

/** Up to `limit` characters, starting a little before the first founder mention if it is further in. */
function excerpt(text: string, limit: number): string {
  const match = FOUNDER_WORD.exec(text);
  const start =
    !match || match.index <= limit ? 0 : Math.max(0, match.index - Math.floor(limit / 3));
  return text.slice(start, start + limit);
}

interface Page {
  url: string;
  html: string;
  text: string;
  links: string[];
}

const footerOf = (html: string): string =>
  [...html.matchAll(/<footer\b[\s\S]*?<\/footer>/gi)].map((match) => match[0]).join("\n");

/**
 * The LLM or the article can hand back the company itself as a "founder"
 * ("Algorithmic Biologics Pvt" for Algorithmic Biologics). Reject names that
 * share the company's distinctive words.
 */
export function isCompanyName(name: string, company: string): boolean {
  const normalize = (value: string) =>
    value
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  const person = normalize(name);
  const target = normalize(company);
  if (!person || !target) return false;
  if (person === target) return true;
  const companyTokens = new Set(target.split(" ").filter((token) => token.length >= 3));
  if (companyTokens.size === 0) return false;
  const overlap = person
    .split(" ")
    .filter((token) => companyTokens.has(token) && token.length >= 3).length;
  return overlap >= Math.min(2, companyTokens.size);
}

export async function enrichCompany(
  deps: EnrichDeps,
  companyId: string,
  options: EnrichOptions = {},
): Promise<EnrichOutcome> {
  const { store } = deps;
  const company = await store.getCompany(companyId);
  if (!company) return { status: "failed", reason: "company not found" };
  if (!company.domain) return { status: "failed", reason: "no domain to enrich" };
  const domain = company.domain;

  // A suppressed domain is never crawled or probed.
  if (deps.suppression && (await deps.suppression.isSuppressed(domain))) {
    await traceDecision(store, companyId, "enrich.suppressed", "skipped", { domain });
    return { status: "failed", reason: "domain suppressed" };
  }

  // 1) Crawl. Firecrawl renders the first pages (team/leadership first);
  // plain HTTP covers the rest and every fallback. A dead path never fails.
  const pages = await traced(
    store,
    companyId,
    "enrich.crawl",
    async () => {
      const fetched: Page[] = [];
      const reader = deps.pageReader;
      const maxScrapes = deps.maxScrapes ?? 3;
      let rendered = 0;
      const seen = new Set<string>();
      const discovered: string[] = [];

      const readPage = async (url: string): Promise<Page | null> => {
        if (reader && rendered < maxScrapes) {
          const read = await reader.read(url);
          if (read) {
            if (read.provider === "firecrawl") rendered += 1;
            return { url: read.url, html: read.html ?? "", text: read.text, links: read.links };
          }
        }
        try {
          const response = await deps.http.get(url);
          if (response.status < 200 || response.status >= 400 || !response.body) return null;
          return {
            url,
            html: response.body,
            text: htmlToText(response.body),
            links: extractLinks(response.body, url).map((link) => link.url),
          };
        } catch {
          return null; // one unreachable path is not an enrichment failure
        }
      };

      const collectLinks = (page: Page) => {
        const site = getDomain(domain);
        for (const link of page.links) {
          let parsed: URL;
          try {
            parsed = new URL(link);
          } catch {
            continue;
          }
          if (parsed.protocol !== "http:" && parsed.protocol !== "https:") continue;
          if (!site || getDomain(parsed.hostname) !== site) continue;
          if (SKIP_LINK.test(parsed.pathname)) continue;
          const clean = `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, "");
          if (!clean || seen.has(clean) || discovered.includes(clean)) continue;
          discovered.push(clean);
        }
        discovered.sort((a, b) => linkTier(a) - linkTier(b));
      };

      const visit = async (url: string) => {
        if (seen.has(url)) return;
        seen.add(url);
        const page = await readPage(url);
        if (!page) return;
        fetched.push(page);
        collectLinks(page);
      };

      // Known paths first (team/leadership at the top), then links discovered
      // on those pages: the site's own structure beats our guesses.
      for (const path of CRAWL_PATHS) {
        if (fetched.length >= MAX_PAGES) break;
        await visit(`https://${domain}${path}`);
      }
      while (fetched.length < MAX_PAGES && discovered.length > 0) {
        await visit(discovered.shift() as string);
      }
      return fetched;
    },
    (fetched) => ({ pages: fetched.map((page) => new URL(page.url).pathname), count: fetched.length }),
  );

  if (pages.length === 0) {
    return failureOrRetry(store, companyId, "no page reachable", options);
  }

  // 1b) Company blurb from the homepage meta tags. Stored even when no JD exists:
  // downstream it stands in for a missing job description.
  const homepage =
    pages.find((page) => {
      try {
        return new URL(page.url).pathname === "/";
      } catch {
        return false;
      }
    }) ?? pages[0];
  const description = homepage ? metaDescription(homepage.html) : null;
  if (description) await store.updateCompany(companyId, { description });
  await traceDecision(store, companyId, "enrich.description", description ? "ok" : "empty", {
    chars: description?.length ?? 0,
  });

  // 2) The funding article (LinkedIn + founder fallback).
  let articleHtml = "";
  let articleText = "";
  try {
    const article = await deps.http.get(company.sourceUrl);
    if (article.status >= 200 && article.status < 400 && article.body) {
      articleHtml = article.body;
      articleText = htmlToText(article.body);
    }
  } catch {
    // article unavailable: site evidence is enough
  }
  await traceDecision(store, companyId, "enrich.article", articleText ? "ok" : "unavailable", {
    url: company.sourceUrl,
  });

  // 3) LinkedIn: read from page/article links only, never fetched.
  const linkedinUrl = await traced(
    store,
    companyId,
    "enrich.linkedin",
    async () => {
      for (const page of pages) {
        for (const link of page.links) {
          const normalized = normalizeLinkedInCompanyUrl(link);
          if (normalized) return normalized;
        }
        const found = findLinkedInCompanyUrl(page.html, page.url);
        if (found) return found;
      }
      // Article links often point at the publisher's LinkedIn: keep only a
      // slug that matches the company itself.
      const fromArticle = articleHtml
        ? findLinkedInCompanyUrl(articleHtml, company.sourceUrl)
        : null;
      return fromArticle && linkedInMatchesCompany(fromArticle, company.name)
        ? fromArticle
        : null;
    },
    (found) => ({ linkedinUrl: found }),
  );
  if (linkedinUrl) await store.updateCompany(companyId, { linkedinUrl });

  // 4) Founders: team/leadership text first, then the other pages, each with a
  // budget so a long homepage can never push the team page out of the prompt.
  const isTeamPage = (page: Page) => /\/(team|leadership)/i.test(new URL(page.url).pathname);
  const teamPages = pages.filter(isTeamPage);
  const otherPages = pages.filter((page) => !isTeamPage(page));
  const allText = pages.map((page) => page.text).join("\n\n");
  const founderText = [...teamPages, ...otherPages]
    .map((page) => excerpt(page.text, isTeamPage(page) ? TEAM_PAGE_BUDGET : OTHER_PAGE_BUDGET))
    .join("\n\n---\n\n")
    .slice(0, FOUNDER_TEXT_MAX);

  let founders: FounderCandidate[] = [];
  const llm = deps.llm;
  if (llm?.enabled) {
    try {
      const extracted = await traced(
        store,
        companyId,
        "enrich.founders_llm",
        () => llm.extractFounders({ company: company.name, text: founderText }),
        (result) => ({ raw: result.founders.length }),
      );
      founders = verifyFounders(extracted.founders, founderText);
      await traceDecision(
        store,
        companyId,
        "enrich.founders_verified",
        founders.length > 0 ? "ok" : "empty",
        { kept: founders.map((founder) => founder.name) },
      );
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      await traceDecision(store, companyId, "enrich.founders_llm", "error", { reason });
      // Retryable unless this was the last attempt; then fall back to the article.
      if (!options.isLastAttempt) throw err;
    }
  }

  if (founders.length === 0) {
    founders = await traced(
      store,
      companyId,
      "enrich.founders_article",
      async () => foundersFromArticle(articleText, company.name),
      (result) => ({ found: result.map((founder) => founder.name) }),
    );
  }

  // 4b) Last resort: web search. A scraped page with a literal name+snippet
  // is enough; without a page reader, two agreeing results are required.
  if (founders.length === 0 && deps.webSearch) {
    const webSearch = deps.webSearch;
    const llm = deps.llm;
    const token = company
      .name.toLowerCase()
      .split(/\s+/)
      .map((part) => part.replace(/[^a-z0-9]/g, ""))
      .filter((part) => part.length >= 3)
      .sort((a, b) => b.length - a.length)[0] ?? "";
    const mentionsCompany = (result: { title: string; url: string; snippet: string }) =>
      `${result.title} ${result.snippet} ${result.url}`.toLowerCase().includes(token);

    try {
      founders = await traced(
        store,
        companyId,
        "enrich.founders_search",
        async () => {
          const results = (await webSearch.search(`${company.name} founders`)).filter(mentionsCompany);

          if (llm?.enabled) {
            for (const result of results.slice(0, 2)) {
              let text = `${result.title}\n${result.snippet}`;
              let evidenceUrl = result.url;
              if (deps.pageReader) {
                const page = await deps.pageReader.read(result.url);
                if (page) {
                  text = page.text;
                  evidenceUrl = page.url;
                }
              }
              const extracted = await llm.extractFounders({ company: company.name, text });
              const verified = verifyFounders(extracted.founders, text);
              if (verified.length > 0) {
                return verified.map((founder) => ({
                  ...founder,
                  source: "search" as const,
                  evidenceUrl,
                }));
              }
            }
            return [];
          }

          return mineFounders(results, company.name).map((mined) => ({
            name: mined.name,
            title: mined.title,
            evidence: mined.evidence,
            source: "search" as const,
          }));
        },
        (result) => ({ provider: webSearch.name, found: result.map((founder) => founder.name) }),
      );
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      await traceDecision(store, companyId, "enrich.founders_search", "error", { reason });
    }
  }

  // 4c) Never let the company itself pass as a founder.
  const cleanedFounders = founders.filter(
    (founder) => !isCompanyName(founder.name, company.name),
  );
  if (cleanedFounders.length !== founders.length) {
    await traceDecision(store, companyId, "enrich.founders_cleanup", "ok", {
      dropped: founders
        .filter((founder) => !cleanedFounders.includes(founder))
        .map((founder) => founder.name),
    });
  }
  founders = cleanedFounders;

  // 5) Company-level filters, before any email lookup/enqueue.
  const verdicts = evaluateCompanyFilters({
    text: allText,
    round: company.round,
    founderCount: founders.length,
  });
  const bypass = new Set<string>();
  if (options.includeLarge) bypass.add("too_large");
  if (options.force) {
    bypass.add("too_large");
    bypass.add("not_software");
  }
  const blocking = verdicts.filter((verdict) => !bypass.has(verdict.reason));
  await traceDecision(store, companyId, "enrich.filters", blocking.length > 0 ? "skip" : "ok", {
    verdicts: verdicts.map((verdict) => ({
      reason: verdict.reason,
      detail: verdict.detail,
      bypassed: bypass.has(verdict.reason),
    })),
  });
  if (blocking.length > 0) {
    const verdict = blocking[0];
    if (!verdict) return { status: "skipped", reason: "too_large" };
    await store.updateCompany(companyId, { status: "skipped", skipReason: verdict.reason });
    await store.recordEvent({
      level: "info",
      kind: "skip",
      companyId,
      detail: { company: company.name, reason: verdict.reason, detail: verdict.detail },
    });
    return { status: "skipped", reason: verdict.reason };
  }

  // 6) Emails -> site_emails; only addresses at the company's own domain.
  // An article's or a vendor's address says nothing about its naming pattern,
  // and must never become pattern evidence.
  const emailHaystack = `${pages.map((page) => `${page.html}\n${page.text}`).join("\n")}\n${pages
    .map((page) => footerOf(page.html))
    .join("\n")}\n${articleHtml}`;
  const harvested = [...new Set(extractEmails(emailHaystack))];
  const emails = harvested.filter((email) => isEmailAtDomain(email, domain));
  const emailSource = new Map<string, string>();
  for (const page of pages) {
    for (const email of extractEmails(`${page.html}\n${page.text}`)) {
      if (!emailSource.has(email)) emailSource.set(email, page.url);
    }
  }
  for (const email of extractEmails(articleHtml)) {
    if (!emailSource.has(email)) emailSource.set(email, company.sourceUrl);
  }
  const founderNames = founders
    .map((founder) => splitFounderName(founder.name))
    .filter((name) => name.lastName.length > 0);
  const classified: Array<{ email: string; kind: ReturnType<typeof classifyAddress> }> = [];
  for (const email of emails) {
    if (deps.suppression && (await deps.suppression.isSuppressed(email))) continue;
    classified.push({ email, kind: classifyAddress(email, founderNames) });
  }

  await traced(
    store,
    companyId,
    "enrich.emails",
    async () => {
      for (const entry of classified) {
        await store.upsertSiteEmail({
          companyId,
          email: entry.email,
          kind: entry.kind,
          sourceUrl: emailSource.get(entry.email) ?? pages[0]?.url ?? null,
        });
      }
      return classified;
    },
    (saved) => ({
      count: saved.length,
      droppedExternal: harvested.length - emails.length,
      founder: saved.filter((entry) => entry.kind === "founder").map((entry) => entry.email),
      generic: saved.filter((entry) => entry.kind === "generic").length,
      support: saved.filter((entry) => entry.kind === "support").length,
    }),
  );

  const pattern = inferSitePattern(
    classified.filter((entry) => isPatternEvidence(entry.kind)).map((entry) => entry.email),
    founderNames,
    domain,
  );
  if (pattern) {
    await traced(
      store,
      companyId,
      "enrich.pattern",
      async () => {
        await store.upsertDomainPattern({
          domain,
          pattern: pattern.format,
          evidenceCount: pattern.evidence,
        });
        return pattern;
      },
      (saved) => ({ pattern: saved.format, evidence: saved.evidence }),
    );
  }

  // 7) Upsert founders, enqueue guess-emails per founder.
  let enqueued = 0;
  for (const founder of founders) {
    const { firstName, lastName } = splitFounderName(founder.name);
    if (!firstName || !lastName) {
      await traceDecision(store, companyId, "enrich.upsert_founder", "skipped_single_name", {
        name: founder.name,
      });
      continue;
    }
    const saved = await traced(
      store,
      companyId,
      "enrich.upsert_founder",
      () =>
        store.upsertFounder({
          companyId,
          firstName,
          lastName,
          title: founder.title,
          evidenceUrl:
            founder.evidenceUrl ??
            (founder.source === "site"
              ? (pages.find((page) => /\/(team|leadership)/i.test(page.url))?.url ??
                pages[0]?.url ??
                company.sourceUrl)
              : company.sourceUrl),
          evidenceSnippet: founder.evidence,
        }),
      (result) => ({ id: result.id, created: result.created }),
    );
    await deps.enqueueGuessEmails({
      firstName,
      lastName,
      domain,
      ...(options.force ? { force: true } : {}),
    });
    enqueued += 1;
    void saved;
  }

  await store.updateCompany(companyId, {
    // With no founders there is nobody to contact: needs_contact right away.
    // With founders, the guess-emails verification decides enriched/needs_contact.
    ...(founders.length === 0 ? { status: "needs_contact" as const } : {}),
    skipReason: null,
    failureReason: null,
  });
  await traceDecision(store, companyId, "enrich.done", "ok", {
    founders: founders.length,
    emails: emails.length,
    enqueued,
  });

  return {
    status: "enriched",
    founders: founders.length,
    emails: emails.length,
    linkedinUrl,
  };
}

async function failureOrRetry(
  store: Stage6Store,
  companyId: string,
  reason: string,
  options: EnrichOptions,
): Promise<EnrichOutcome> {
  if (!options.isLastAttempt) {
    await traceDecision(store, companyId, "enrich.retry", "retry", { reason });
    return { status: "retry", reason };
  }
  await store.updateCompany(companyId, { status: "failed", failureReason: reason });
  await traceDecision(store, companyId, "enrich.failed", "failed", { reason });
  return { status: "failed", reason };
}
