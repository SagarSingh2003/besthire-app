// Runs one labeled case through the real pipeline (extract -> resolve ->
// enrich) with recorded pages and an injected (live in the CLI) LLM.

import { htmlToText } from "../../src/sources/html-text.js";
import type { Extractor } from "../../src/lib/extract/types.js";
import { enrichCompany } from "../../src/lib/enrich/enrich.js";
import type { FoundersLlm, GuessEmailsPayload } from "../../src/lib/enrich/enrich.js";
import { resolveCompanyDomain } from "../../src/lib/resolve/resolve.js";
import type { EvalCase } from "./dataset.js";
import { MemoryStage6Store } from "./memory-store.js";
import { replayHttp } from "./replay.js";

export interface RunCaseDeps {
  extractor: Extractor;
  llm?: FoundersLlm | null;
}

export interface CaseOutput {
  id: string;
  companyName: string | null;
  domain: string | null;
  founders: string[];
  linkedinUrl: string | null;
  skippedNotSoftware: boolean;
  skippedTooLarge: boolean;
  enqueued: GuessEmailsPayload[];
  error?: string;
}

export function failedOutput(id: string, err: unknown): CaseOutput {
  return {
    id,
    companyName: null,
    domain: null,
    founders: [],
    linkedinUrl: null,
    skippedNotSoftware: false,
    skippedTooLarge: false,
    enqueued: [],
    error: err instanceof Error ? err.message : String(err),
  };
}

export async function runCase(evalCase: EvalCase, deps: RunCaseDeps): Promise<CaseOutput> {
  const articleHtml = evalCase.pages[evalCase.articleUrl];
  if (!articleHtml) {
    throw new Error(`case ${evalCase.id} has no recorded page for ${evalCase.articleUrl}`);
  }
  const articleText = htmlToText(articleHtml);
  const title =
    articleHtml
      .match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]
      ?.replace(/<[^>]+>/g, " ")
      .trim() || evalCase.companyName;

  const extraction = await deps.extractor.extract({
    title,
    url: evalCase.articleUrl,
    text: articleText,
  });
  const companyName = extraction.company?.trim() ?? null;

  const store = new MemoryStage6Store();
  const companyId = "eval-company";
  store.companies.set(companyId, {
    id: companyId,
    name: companyName ?? "(unknown)",
    domain: null,
    registrableDomain: null,
    linkedinUrl: null,
    round: extraction.round,
    sourceUrl: evalCase.articleUrl,
    status: "new",
    skipReason: null,
    failureReason: null,
  });

  const http = replayHttp(evalCase.pages);
  const enqueued: GuessEmailsPayload[] = [];

  await resolveCompanyDomain({ store, http }, companyId, { isLastAttempt: true });
  await enrichCompany(
    {
      store,
      http,
      llm: deps.llm ?? null,
      enqueueGuessEmails: async (payload) => {
        enqueued.push(payload);
      },
    },
    companyId,
    { isLastAttempt: true },
  );

  const company = await store.getCompany(companyId);
  return {
    id: evalCase.id,
    companyName,
    domain: company?.domain ?? null,
    founders: store.founders.map((founder) => `${founder.firstName} ${founder.lastName}`.trim()),
    linkedinUrl: company?.linkedinUrl ?? null,
    skippedNotSoftware: company?.skipReason === "not_software",
    skippedTooLarge: company?.skipReason === "too_large",
    enqueued,
  };
}
