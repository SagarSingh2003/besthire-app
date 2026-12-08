// Job processors. discover, guess-emails, resolve-domain and enrich-company
// are wired; each step's real work lives in src/lib.

import { z } from "zod";
import type { Job } from "bullmq";
import type { EmailGuessService } from "../lib/email/email-guess-service.js";
import type { DiscoverRunner } from "../lib/discover/discover.js";
import type { LlmExtractor } from "../lib/extract/llm.js";
import type { HttpClient } from "../lib/http/http-client.js";
import type {
  EnrichCompanyPayload,
  GuessEmailsPayload,
  QueueName,
} from "../lib/queues/names.js";
import type { JobProcessor } from "../lib/queues/worker.js";
import type { SearchProvider } from "../lib/resolve/search-provider.js";
import type { PageReader } from "../lib/crawl/page-reader.js";
import type { WebSearchProvider } from "../lib/search/web-search.js";
import type { Stage6Store } from "../lib/stage6/store.js";
import { enrichCompany } from "../lib/enrich/enrich.js";
import { resolveCompanyDomain } from "../lib/resolve/resolve.js";

const guessEmailsPayloadSchema = z.object({
  firstName: z.string().min(1),
  lastName: z.string().min(1),
  domain: z.string().min(3),
  force: z.boolean().optional(),
});

const discoverPayloadSchema = z.object({
  since: z.iso.datetime().optional(),
});

const resolveDomainPayloadSchema = z.object({ companyId: z.uuid() });
const enrichCompanyPayloadSchema = z.object({
  companyId: z.uuid(),
  includeLarge: z.boolean().optional(),
  force: z.boolean().optional(),
});

export interface Stage6ProcessorDeps {
  store: Stage6Store;
  http: HttpClient;
  search?: SearchProvider | null;
  llm?: LlmExtractor | null;
  /** Addresses/domains that must never be contacted. */
  suppression?: { isSuppressed(value: string): Promise<boolean> } | null;
  /** Optional keyless web search for founder names. */
  webSearch?: WebSearchProvider | null;
  /** Rendered-page reader (Firecrawl) for the enrich crawl. */
  pageReader?: PageReader | null;
  /** Max rendered pages per company. */
  maxScrapes?: number;
  enqueueEnrich: (payload: EnrichCompanyPayload) => Promise<void>;
  enqueueGuessEmails: (payload: GuessEmailsPayload) => Promise<void>;
}

export interface ProcessorDeps {
  emailGuess: EmailGuessService;
  /** Shared client for source processors. */
  http: HttpClient;
  discover?: DiscoverRunner;
  /** Hands a newly discovered company to the resolve-domain queue. */
  enqueueResolveDomain?: (companyId: string) => Promise<void>;
  stage6?: Stage6ProcessorDeps;
}

/** True when the job has no attempts left (retries exhausted). */
export function isLastAttempt(job: Pick<Job, "attemptsMade" | "opts">): boolean {
  const attempts = job.opts.attempts ?? 1;
  return job.attemptsMade + 1 >= attempts;
}

export function createProcessors(
  deps: ProcessorDeps,
): Partial<Record<QueueName, JobProcessor>> {
  const processors: Partial<Record<QueueName, JobProcessor>> = {
    "guess-emails": async (job) => {
      const data = guessEmailsPayloadSchema.parse(job.data);
      await deps.emailGuess.submit(data);
    },
  };

  if (deps.discover) {
    const discover = deps.discover;
    const enqueueResolveDomain = deps.enqueueResolveDomain;
    processors.discover = async (job) => {
      const data = discoverPayloadSchema.parse(job.data ?? {});
      const result = await discover.run(data.since ? new Date(data.since) : undefined);
      if (enqueueResolveDomain) {
        for (const companyId of result.createdCompanyIds) {
          await enqueueResolveDomain(companyId);
        }
      }
    };
  }

  if (deps.stage6) {
    const stage6 = deps.stage6;

    processors["resolve-domain"] = async (job) => {
      const payload = resolveDomainPayloadSchema.parse(job.data);
      const outcome = await resolveCompanyDomain(
        {
          store: stage6.store,
          http: stage6.http,
          search: stage6.search ?? null,
          suppression: stage6.suppression ?? null,
        },
        payload.companyId,
        { isLastAttempt: isLastAttempt(job) },
      );
      if (outcome.status === "resolved") {
        await stage6.enqueueEnrich({ companyId: payload.companyId });
      }
      // Throw on retry: BullMQ applies the jitter backoff. failed/skipped are final.
      if (outcome.status === "retry") throw new Error(outcome.reason);
    };

    processors["enrich-company"] = async (job) => {
      const payload = enrichCompanyPayloadSchema.parse(job.data);
      const outcome = await enrichCompany(
        {
          store: stage6.store,
          http: stage6.http,
          llm: stage6.llm ?? null,
          enqueueGuessEmails: stage6.enqueueGuessEmails,
          suppression: stage6.suppression ?? null,
          webSearch: stage6.webSearch ?? null,
          pageReader: stage6.pageReader ?? null,
          maxScrapes: stage6.maxScrapes,
        },
        payload.companyId,
        {
          includeLarge: payload.includeLarge,
          force: payload.force,
          isLastAttempt: isLastAttempt(job),
        },
      );
      if (outcome.status === "retry") throw new Error(outcome.reason);
    };
  }

  return processors;
}
