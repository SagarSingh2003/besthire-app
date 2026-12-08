// The discover run: pull every source, round-robin the items, extract, apply
// early skips, and upsert companies. One company is processed at most once per
// run even when several sources mention it.

import { htmlToText } from "../../sources/html-text.js";
import type { FundingItem, Source } from "../../sources/types.js";
import type { Extractor } from "../extract/types.js";
import { classifyPage, pickCandidateSiteUrl, type PageClassifier } from "./wrong-page.js";

export type DiscoverSkipReason = "not_funding_news" | "wrong_page";

export interface DiscoverSkip {
  /** Skip reasons always name the company (or the headline when unknown). */
  company: string;
  reason: DiscoverSkipReason;
  detail?: string;
}

export interface UpsertCompanyInput {
  name: string;
  domain?: string | null;
  source: string;
  sourceUrl: string;
  round?: string | null;
  amountText?: string | null;
  announcedAt?: Date | null;
}

export interface ScrapeRunInput {
  source: string;
  startedAt: Date;
  finishedAt: Date;
  itemsFound: number;
  itemsNew: number;
  error?: string | null;
}

export interface EventInput {
  level: string;
  kind: string;
  companyId?: string | null;
  detail?: Record<string, unknown>;
}

/** Persistence needed by a discover run (drizzle implementation in db/). */
export interface DiscoverStore {
  lastRunAt(): Promise<Date | null>;
  upsertCompany(input: UpsertCompanyInput): Promise<{ id: string; created: boolean }>;
  recordScrapeRun(run: ScrapeRunInput): Promise<void>;
  recordEvent(event: EventInput): Promise<void>;
}

interface DiscoverLogger {
  info: (obj: unknown, msg: string) => void;
  warn: (obj: unknown, msg: string) => void;
  error: (obj: unknown, msg: string) => void;
}

export interface DiscoverDeps {
  sources: Source[];
  extractor: Extractor;
  /** Fetches and reduces an article page to text; null when unavailable. */
  fetchArticleText: (url: string) => Promise<string | null>;
  store: DiscoverStore;
  logger?: DiscoverLogger;
  pageClassifier?: PageClassifier;
  now?: () => Date;
  /** Summaries shorter than this trigger an article fetch. */
  minArticleChars?: number;
  /** Keep only the newest N items per source (feeds can be long). */
  maxItemsPerSource?: number;
  /** Overrides the "since last successful run" watermark. */
  since?: Date;
  /** Per-source health hook (feeds the source-success-rate alert). */
  onSourceStats?: (stats: {
    source: string;
    itemsFound: number;
    itemsNew: number;
    error?: string;
  }) => void | Promise<void>;
}

export interface DiscoverRunResult {
  startedAt: Date;
  itemsFound: number;
  companiesNew: number;
  /** Ids of companies created by this run (handed to the resolve-domain queue). */
  createdCompanyIds: string[];
  processed: number;
  skipped: DiscoverSkip[];
  perSource: Array<{ source: string; itemsFound: number; itemsNew: number; error?: string }>;
}

/** Round-robin: one item per source at a time, so one run draws from all. */
function interleave<T>(batches: Array<{ source: string; items: T[] }>): Array<{ source: string; item: T }> {
  const out: Array<{ source: string; item: T }> = [];
  const cursors = batches.map(() => 0);
  let took = true;
  while (took) {
    took = false;
    batches.forEach((batch, index) => {
      const cursor = cursors[index] ?? 0;
      const item = batch.items[cursor];
      if (item === undefined) return;
      cursors[index] = cursor + 1;
      out.push({ source: batch.source, item });
      took = true;
    });
  }
  return out;
}

export const companyKey = (name: string): string =>
  name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "");

export async function runDiscover(deps: DiscoverDeps): Promise<DiscoverRunResult> {
  const now = deps.now ?? (() => new Date());
  const startedAt = now();
  const since = deps.since ?? (await deps.store.lastRunAt()) ?? new Date(0);
  const minChars = deps.minArticleChars ?? 280;

  const batches = await Promise.all(
    deps.sources.map(async (source) => {
      try {
        const fetched = await source.fetchNew(since);
        const max = deps.maxItemsPerSource;
        const items =
          max && fetched.length > max
            ? [...fetched].sort((a, b) => (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0)).slice(0, max)
            : fetched;
        return { source: source.name, items };
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        deps.logger?.warn({ source: source.name, err: error }, "source fetch failed");
        return { source: source.name, items: [] as FundingItem[], error };
      }
    }),
  );

  const items = interleave(batches.map((batch) => ({ source: batch.source, items: batch.items })));
  const seen = new Set<string>();
  const skipped: DiscoverSkip[] = [];
  const newBySource = new Map<string, number>();
  const createdCompanyIds: string[] = [];
  let processed = 0;
  let companiesNew = 0;
  let runError: string | undefined;

  try {
    for (const { source, item } of items) {
      let text = item.summary ? htmlToText(item.summary) : "";
      if (text.length < minChars) {
        const article = await deps.fetchArticleText(item.url).catch(() => null);
        if (article) text = article;
      }

      // Extraction errors (e.g. bad LLM JSON after one retry) propagate and
      // fail the job: they are retryable and never become a company skip.
      const extraction = await deps.extractor.extract({
        title: item.title,
        url: item.url,
        text,
      });
      const company = (extraction.company ?? "").trim();

      if (!extraction.isFundingNews || !company) {
        const skip: DiscoverSkip = {
          company: company || item.title,
          reason: "not_funding_news",
        };
        skipped.push(skip);
        await deps.store.recordEvent({
          level: "info",
          kind: "skip",
          detail: { company: skip.company, reason: skip.reason, source, url: item.url },
        });
        continue;
      }

      const key = companyKey(company);
      if (seen.has(key)) continue; // never process a company twice in a run
      seen.add(key);
      processed += 1;

      // Early skip: an article or job-board URL must not become the company site.
      const candidateUrl = pickCandidateSiteUrl(company, text, item.url);
      let domain: string | null = null;
      if (candidateUrl) {
        const label = await classifyPage(
          { url: candidateUrl, articleUrl: item.url, company },
          { ...(deps.pageClassifier ? { classifier: deps.pageClassifier } : {}) },
        );
        if (label === "wrong_page") {
          const skip: DiscoverSkip = { company, reason: "wrong_page", detail: candidateUrl };
          skipped.push(skip);
          await deps.store.recordEvent({
            level: "warn",
            kind: "skip",
            detail: { company, reason: skip.reason, url: candidateUrl, source },
          });
          continue;
        }
        try {
          domain = new URL(candidateUrl).hostname.replace(/^www\./, "");
        } catch {
          domain = null;
        }
      }

      const upsert = await deps.store.upsertCompany({
        name: company,
        domain,
        source,
        sourceUrl: item.url,
        round: extraction.round,
        amountText: extraction.amount,
        announcedAt: item.publishedAt ?? null,
      });
      if (upsert.created) {
        companiesNew += 1;
        createdCompanyIds.push(upsert.id);
        newBySource.set(source, (newBySource.get(source) ?? 0) + 1);
      }
      // Provenance: where the company facts came from.
      await deps.store.recordEvent({
        level: "info",
        kind: "company_extracted",
        companyId: upsert.id,
        detail: {
          company,
          source,
          sourceUrl: item.url,
          extractor: extraction.source,
          round: extraction.round,
          amount: extraction.amount,
        },
      });
    }
  } catch (err) {
    runError = err instanceof Error ? err.message : String(err);
    throw err;
  } finally {
    const finishedAt = now();
    for (const batch of batches) {
      const itemsNew = newBySource.get(batch.source) ?? 0;
      await deps.store.recordScrapeRun({
        source: batch.source,
        startedAt,
        finishedAt,
        itemsFound: batch.items.length,
        itemsNew,
        error: batch.error ?? runError ?? null,
      });
      await deps.onSourceStats?.({
        source: batch.source,
        itemsFound: batch.items.length,
        itemsNew,
        ...(batch.error ? { error: batch.error } : {}),
      });
    }
  }

  deps.logger?.info(
    { itemsFound: items.length, companiesNew, skipped: skipped.length },
    "discover run finished",
  );
  return {
    startedAt,
    itemsFound: items.length,
    companiesNew,
    createdCompanyIds,
    processed,
    skipped,
    perSource: batches.map((batch) => ({
      source: batch.source,
      itemsFound: batch.items.length,
      itemsNew: newBySource.get(batch.source) ?? 0,
      ...(batch.error ? { error: batch.error } : {}),
    })),
  };
}

export interface DiscoverRunner {
  run(since?: Date): Promise<DiscoverRunResult>;
}

/** Bound runner for the BullMQ `discover` processor. */
export function createDiscoverRunner(deps: Omit<DiscoverDeps, "since">): DiscoverRunner {
  return {
    run: (since) => runDiscover(since ? { ...deps, since } : deps),
  };
}
