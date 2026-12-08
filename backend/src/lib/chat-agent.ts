// Intent routing for the constrained BestHire chat agent. The agent can only
// search jobs, check the fit of the selected job, and apply to it - Gemini maps
// free text onto those intents, with a deterministic keyword fallback.
//
// The Gemini client is imported lazily so the pure fallback stays testable
// without loading the environment-validation module.

export type ChatIntent = "SEARCH_JOBS" | "FIT_CHECK" | "APPLY" | "UNKNOWN";

/** Which job source a search should draw from. ANY keeps the in-house-first mix. */
export type JobSourceFilter = "ANY" | "INHOUSE" | "SCRAPED";

const INTENTS: readonly ChatIntent[] = ["SEARCH_JOBS", "FIT_CHECK", "APPLY", "UNKNOWN"];
const SOURCES: readonly JobSourceFilter[] = ["ANY", "INHOUSE", "SCRAPED"];

/** Keyword routing used when Gemini is unavailable, fails, or returns junk. */
export function fallbackIntent(message: string): ChatIntent {
  const text = message.toLowerCase();
  if (/\b(apply|application|submit|send (it|my))\b/.test(text)) return "APPLY";
  if (
    /\b(find|search|show|browse|recommend|suggest|any)\b/.test(text) &&
    /\b(job|jobs|role|roles|opening|openings|position|positions|work)\b/.test(text)
  ) {
    return "SEARCH_JOBS";
  }
  if (/\b(fit|fits|match|matches|suitable|qualify|qualified|good (for|match)|worth)\b/.test(text)) {
    return "FIT_CHECK";
  }
  if (/\b(job|jobs|role|roles)\b/.test(text)) return "SEARCH_JOBS";
  return "UNKNOWN";
}

/**
 * Keyword routing for the source filter. "posted directly on the platform"
 * means in-house; scraped/imported/external means the company-site postings.
 */
export function fallbackSourceFilter(message: string): JobSourceFilter {
  const text = message.toLowerCase();
  if (/\b(scraped|crawled|imported|external|from the web|company sites?)\b/.test(text)) {
    return "SCRAPED";
  }
  if (/\b(in-?house|directly|on (the|this) platform|posted (here|by)|native|besthire)\b/.test(text)) {
    return "INHOUSE";
  }
  return "ANY";
}

/** True when the user asked for roles that fit/match them rather than a plain browse. */
export function fallbackFitOnly(message: string): boolean {
  return /\b(fit|fits|matching|match(es)?|relevant|suitable|good (for|match)|right for me|for me)\b/.test(
    message.toLowerCase(),
  );
}

export interface JobReference {
  jobTitle: string | null;
  companyName: string | null;
}

const cleanRef = (value: string): string =>
  value
    .replace(/^["'“”]+|["'“”]+$/g, "")
    .replace(/[.!?]+$/g, "")
    .trim();

/**
 * Pulls the company/role out of phrasings like "Apply to Sagar Company for the
 * Apprentice - Operations role" or "apply to the Backend Engineer role at Acme".
 */
export function fallbackJobReference(message: string): JobReference {
  const forMatch = message.match(
    /apply(?:ing)?\s+to\s+(.+?)\s+for\s+(?:the\s+)?(.+?)(?:\s+(?:role|position|job))?[.!?]*$/i,
  );
  if (forMatch) {
    return { companyName: cleanRef(forMatch[1] ?? ""), jobTitle: cleanRef(forMatch[2] ?? "") };
  }
  const atMatch = message.match(
    /apply(?:ing)?\s+to\s+(?:the\s+)?(.+?)(?:\s+(?:role|position|job))?\s+at\s+(.+?)[.!?]*$/i,
  );
  if (atMatch) {
    return { jobTitle: cleanRef(atMatch[1] ?? ""), companyName: cleanRef(atMatch[2] ?? "") };
  }
  return { jobTitle: null, companyName: null };
}

export interface ChatClassification {
  intent: ChatIntent;
  source: JobSourceFilter;
  /** The user wants only roles that actually fit them (the route applies a floor). */
  fitOnly: boolean;
  /** Job named in the message, if any - lets the agent apply without a selected card. */
  jobTitle: string | null;
  companyName: string | null;
}

/**
 * Classifies one user message into an allowed agent intent (plus the job
 * source filter for searches). The model never executes anything - it only
 * picks the intent, and the route does the work.
 */
export async function classifyChatMessage(
  message: string,
  context: { selectedJobTitle?: string | null } = {},
): Promise<ChatClassification> {
  const fallback = (): ChatClassification => {
    const reference = fallbackJobReference(message);
    return {
      intent: fallbackIntent(message),
      source: fallbackSourceFilter(message),
      fitOnly: fallbackFitOnly(message),
      jobTitle: reference.jobTitle,
      companyName: reference.companyName,
    };
  };

  const { geminiConfigured, geminiJson } = await import("./gemini");
  if (!geminiConfigured()) return fallback();

  const result = await geminiJson<{
    intent?: string;
    source?: string;
    fitOnly?: boolean;
    jobTitle?: string;
    companyName?: string;
  }>({
    system: [
      "You route messages for a job-search assistant.",
      "The assistant can ONLY do three things:",
      "SEARCH_JOBS - find jobs that match the candidate's profile.",
      "FIT_CHECK - judge whether the currently selected job is a good fit for the candidate.",
      "APPLY - submit the candidate's application for the currently selected job.",
      "Anything else - small talk, product questions, unclear or unsupported requests - is UNKNOWN.",
      "Classify the user's message into exactly one intent. Never invent other intents.",
      "For SEARCH_JOBS also classify the requested job source:",
      "INHOUSE when the user wants jobs posted directly on the platform (in-house, native, posted here).",
      "SCRAPED when they want scraped/imported/external jobs from company sites.",
      "ANY when they want a mix or did not say - in-house postings are preferred in the mix.",
      "Also set fitOnly to true when the user wants only jobs that fit/match/are relevant to them, and false for a general browse.",
      "When the message names a specific job, copy the role title into jobTitle and the company into companyName, exactly as written; leave both empty otherwise.",
    ].join(" "),
    prompt: [
      context.selectedJobTitle
        ? `Currently selected job: ${context.selectedJobTitle}`
        : "No job is currently selected.",
      `User message: ${message}`,
    ].join("\n"),
    schema: {
      type: "OBJECT",
      properties: {
        intent: {
          type: "STRING",
          enum: ["SEARCH_JOBS", "FIT_CHECK", "APPLY", "UNKNOWN"],
        },
        source: {
          type: "STRING",
          enum: ["ANY", "INHOUSE", "SCRAPED"],
        },
        fitOnly: { type: "BOOLEAN" },
        jobTitle: { type: "STRING" },
        companyName: { type: "STRING" },
      },
      required: ["intent"],
    },
    temperature: 0,
    maxOutputTokens: 64,
    timeoutMs: 6000,
  });

  const intent = result?.intent;
  const source = result?.source;
  const routed = fallback();
  return {
    intent:
      intent && (INTENTS as string[]).includes(intent) ? (intent as ChatIntent) : routed.intent,
    source: source && (SOURCES as string[]).includes(source) ? (source as JobSourceFilter) : routed.source,
    fitOnly: typeof result?.fitOnly === "boolean" ? result.fitOnly : routed.fitOnly,
    jobTitle: result?.jobTitle?.trim() || routed.jobTitle,
    companyName: result?.companyName?.trim() || routed.companyName,
  };
}

