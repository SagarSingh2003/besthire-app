// Chains extractors: the LLM is primary when enabled, the rule-based extractor
// is the fallback (no key, quota, or invalid output after its retry).

import { looksLikeCompanyName, ruleExtract } from "./rule-based.js";
import type { Extraction, ExtractionInput, Extractor } from "./types.js";

/** Cheap gate so the LLM is not asked about obviously irrelevant items. */
const FUNDING_HINT =
  /\b(raise[sd]?|raising|funding|funded|seed|series\s+[a-e]|pre-seed|investment|investors?|round|backed|valuation)\b/i;

export interface ChainExtractorOptions {
  llm?: Pick<Extractor, "extract"> & { enabled: boolean };
  /** Called when the LLM fails and rules take over (for alerting). */
  onLlmFailure?: (error: unknown) => void;
}

export class ChainExtractor implements Extractor {
  constructor(private readonly options: ChainExtractorOptions = {}) {}

  async extract(input: ExtractionInput): Promise<Extraction> {
    const llm = this.options.llm;
    const hint = FUNDING_HINT.test(`${input.title}\n${input.text.slice(0, 400)}`);

    if (llm?.enabled && hint) {
      try {
        const result = await llm.extract(input);
        // The model's company still has to look like a single company name.
        return looksLikeCompanyName(result.company ?? "")
          ? result
          : { ...result, company: null };
      } catch (err) {
        this.options.onLlmFailure?.(err);
        // Fall through to the rules.
      }
    }
    return ruleExtract(input);
  }
}
