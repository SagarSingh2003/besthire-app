// resolve-domain worker: find the company's real domain from the article's
// links (or a search provider) and verify the homepage mentions the company.

import { getDomain } from "tldts";
import { isKnownNonCompanyHost } from "../discover/wrong-page.js";
import { traceDecision, traced } from "../stage6/trace.js";
import type { Stage6Store } from "../stage6/store.js";
import { domainsFromArticle, guessedDomainCandidates, type CandidateDomain } from "./domain-candidates.js";
import type { SearchProvider } from "./search-provider.js";
import { homepageMentionsCompany, parseHomepageMeta } from "./verify-domain.js";

export interface HttpGetter {
  get(url: string): Promise<{ status: number; body: string }>;
}

export interface ResolveDeps {
  store: Stage6Store;
  http: HttpGetter;
  search?: SearchProvider | null;
  /** Addresses/domains that must never be contacted. */
  suppression?: { isSuppressed(value: string): Promise<boolean> } | null;
  maxCandidates?: number;
}

export type ResolveOutcome =
  | { status: "resolved"; domain: string }
  | { status: "failed"; reason: string }
  | { status: "skipped"; reason: "no_domain" }
  | { status: "retry"; reason: string };

export interface ResolveOptions {
  isLastAttempt: boolean;
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return null;
  }
}

export async function resolveCompanyDomain(
  deps: ResolveDeps,
  companyId: string,
  options: ResolveOptions,
): Promise<ResolveOutcome> {
  const { store } = deps;
  const company = await store.getCompany(companyId);
  if (!company) return { status: "failed", reason: "company not found" };

  if (company.domain) {
    await traceDecision(store, companyId, "resolve.already_resolved", "ok", {
      domain: company.domain,
    });
    return { status: "resolved", domain: company.domain };
  }

  // 1) Search provider first (Firecrawl/Google CSE when configured), then
  // domains linked from the funding article.
  let candidates: CandidateDomain[] = [];
  const search = deps.search;
  if (search) {
    try {
      const urls = await traced(
        store,
        companyId,
        "resolve.search",
        () => search.search(`${company.name} official website`),
        (results) => ({ provider: search.name, results: results.length }),
      );
      const seen = new Set<string>();
      candidates = urls
        .filter((url) => !isKnownNonCompanyHost(url))
        .map((url) => ({ url, host: hostOf(url) }))
        .filter((entry): entry is { url: string; host: string } => Boolean(entry.host))
        .filter((entry) => (seen.has(entry.host) ? false : (seen.add(entry.host), true)))
        .map((entry) => ({ host: entry.host, from: entry.url, score: 1 }));
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      await traceDecision(store, companyId, "resolve.search", "error", { reason });
    }
  }

  if (candidates.length === 0) {
    const article = await traced(
      store,
      companyId,
      "resolve.fetch_article",
      () => deps.http.get(company.sourceUrl),
      (result) => ({ url: company.sourceUrl, httpStatus: result.status }),
    );
    candidates =
      article.status >= 200 && article.status < 400
        ? domainsFromArticle(article.body, company.sourceUrl, company.name)
        : [];
    await traceDecision(
      store,
      companyId,
      "resolve.article_links",
      candidates.length > 0 ? "ok" : "empty",
      { candidates: candidates.map((c) => c.host) },
    );
  }

  // 3) Name-based guesses are the last resort (after links and search).
  const seenHosts = new Set(candidates.map((candidate) => candidate.host));
  const guessed = guessedDomainCandidates(company.name).filter(
    (candidate) => !seenHosts.has(candidate.host),
  );
  if (guessed.length > 0) {
    candidates.push(...guessed);
    await traceDecision(store, companyId, "resolve.name_guesses", "ok", {
      hosts: guessed.map((candidate) => candidate.host),
    });
  }

  // 4) Nothing to try: only now (after retries) is no_domain a skip.
  if (candidates.length === 0) {
    if (options.isLastAttempt) {
      await store.updateCompany(companyId, { status: "skipped", skipReason: "no_domain" });
      await traceDecision(store, companyId, "resolve.no_domain", "skipped");
      return { status: "skipped", reason: "no_domain" };
    }
    await traceDecision(store, companyId, "resolve.no_domain", "retry");
    return { status: "retry", reason: "no domain candidates yet" };
  }

  // 4) Verify each homepage title/meta against the company name.
  const max = deps.maxCandidates ?? 8;
  const tried = candidates.slice(0, max);
  let probed = 0;
  for (const candidate of tried) {
    if (deps.suppression && (await deps.suppression.isSuppressed(candidate.host))) {
      await traceDecision(store, companyId, "resolve.verify_homepage", "suppressed", {
        host: candidate.host,
      });
      continue;
    }
    probed += 1;
    const homepageUrl = `https://${candidate.host}/`;
    const page = await traced(
      store,
      companyId,
      "resolve.verify_homepage",
      () => deps.http.get(homepageUrl),
      (result) => ({ host: candidate.host, httpStatus: result.status }),
    );

    if (page.status < 200 || page.status >= 400) {
      await traceDecision(store, companyId, "resolve.verify_homepage", "unreachable", {
        host: candidate.host,
        httpStatus: page.status,
      });
      continue;
    }

    const info = parseHomepageMeta(page.body);
    if (homepageMentionsCompany(company.name, info)) {
      await store.updateCompany(companyId, {
        domain: candidate.host,
        registrableDomain: getDomain(candidate.host) ?? candidate.host,
        status: "domain_resolved",
        skipReason: null,
        failureReason: null,
      });
      await traceDecision(store, companyId, "resolve.verified", "ok", {
        domain: candidate.host,
        title: info.title,
      });
      return { status: "resolved", domain: candidate.host };
    }
    await traceDecision(store, companyId, "resolve.verify_homepage", "mismatch", {
      host: candidate.host,
      title: info.title,
    });
  }

  if (options.isLastAttempt) {
    const reason =
      probed === 0
        ? "all candidate domains are suppressed"
        : `homepage did not mention ${company.name} (tried ${probed} domains)`;
    await store.updateCompany(companyId, { status: "failed", failureReason: reason });
    await traceDecision(store, companyId, "resolve.failed", "failed", { reason });
    return { status: "failed", reason };
  }
  await traceDecision(store, companyId, "resolve.retry", "retry", {
    tried: tried.map((c) => c.host),
  });
  return { status: "retry", reason: "no candidate homepage matched" };
}
