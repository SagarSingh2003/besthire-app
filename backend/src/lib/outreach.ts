/**
 * Gemini-backed outreach generation on top of the pure helpers:
 *  - 3 small proof-of-work ideas sourced from a job description
 *  - a cold email drafted in the candidate's own voice
 *
 * Output is re-validated (the repo rule: never trust the model) and every AI
 * path falls back to a deterministic template.
 */

import { geminiJson } from "./gemini";
import {
  parseDraft,
  parseProofIdeas,
  proofIdeasFromJob,
  templateDraft,
  type DraftInput,
  type OutreachDraft,
  type OutreachJob,
  type ProofIdea,
} from "./outreach-text";

export type { DraftInput, OutreachDraft, OutreachJob, ProofIdea } from "./outreach-text";

const PROOF_SCHEMA = {
  type: "object",
  properties: {
    ideas: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          source: { type: "string" },
          inferred: { type: "boolean" },
          whyItFits: { type: "string" },
          skills: { type: "array", items: { type: "string" } },
          steps: { type: "array", items: { type: "string" } },
          deliverable: { type: "string" },
        },
        required: ["title", "source", "inferred", "whyItFits", "skills", "steps", "deliverable"],
      },
    },
  },
  required: ["ideas"],
};

const DRAFT_SCHEMA = {
  type: "object",
  properties: {
    subject: { type: "string" },
    body: { type: "string" },
    dm: { type: "string" },
  },
  required: ["subject", "body", "dm"],
};

/** 3 proof ideas from the JD, preferring Gemini and falling back to templates. */
export async function suggestProofIdeas(input: {
  job: OutreachJob;
  candidateSkills: string[];
}): Promise<{ ideas: ProofIdea[]; generatedBy: "gemini" | "template" }> {
  const { job } = input;
  const result = await geminiJson<unknown>({
    system:
      "You are a senior engineer helping a candidate turn a job description into small, shippable proof-of-work projects. Be concrete and honest: each idea must be buildable in a few hours to a weekend. Return exactly 3 ideas.",
    prompt: [
      `JOB: ${job.title} at ${job.companyName} (${job.workMode})`,
      `REQUIRED SKILLS: ${job.skills.join(", ") || "not stated"}`,
      `NICE TO HAVE: ${job.niceToHaveSkills.join(", ") || "not stated"}`,
      `CANDIDATE SKILLS: ${input.candidateSkills.join(", ") || "not stated"}`,
      "",
      "JOB DESCRIPTION:",
      job.description.slice(0, 6_000),
      "",
      "For each idea return: title, source, inferred, whyItFits (one sentence tied to the JD), skills (what it proves), steps (3-6 ordered build steps), deliverable (what the candidate publishes).",
      "source must be a short verbatim line from the JOB DESCRIPTION that motivated the idea (for example 'looking for people who have hands-on SAP experience').",
      "inferred must be true when no JD line supports the idea - for example when it comes from the company details, the required-skills list or the candidate's profile - and then source should say what you inferred it from.",
    ].join("\n"),
    schema: PROOF_SCHEMA,
    maxOutputTokens: 1_800,
  });

  const ideas = parseProofIdeas(result);
  return ideas
    ? { ideas, generatedBy: "gemini" }
    : { ideas: proofIdeasFromJob(job, input.candidateSkills), generatedBy: "template" };
}

/** A cold email in the candidate's voice, preferring Gemini and falling back to a template. */
export async function draftOutreachEmail(input: DraftInput): Promise<{
  draft: OutreachDraft;
  generatedBy: "gemini" | "template";
}> {
  const samples = input.samples
    .map((sample) => sample.trim().slice(0, 1_500))
    .filter(Boolean)
    .slice(0, 4);
  const founder = input.founderName ? `FOUNDER: ${input.founderName}` : "FOUNDER: not known";
  const { job, candidate } = input;

  const highlights = (candidate.experiences ?? [])
    .slice(0, 4)
    .map((experience, index) => {
      const lines = [
        experience.title && experience.company
          ? `${experience.title} at ${experience.company}`
          : experience.title ?? experience.company ?? "",
        experience.description ? experience.description.slice(0, 400) : "",
      ].filter(Boolean);
      return lines.length > 0 ? `--- experience ${index + 1} ---\n${lines.join("\n")}` : "";
    })
    .filter(Boolean);

  const result = await geminiJson<unknown>({
    system:
      "You write crisp cold outreach for a job candidate. Mimic the candidate's voice from their writing samples (tone, sentence length, punctuation, vocabulary), but use the samples ONLY as style evidence - never copy their content, facts or phrases. Use ONLY facts from the candidate profile and resume highlights: never invent experience, employers, metrics or numbers. You may reframe real points for impact. " +
      "The subject is value-first and attention-grabbing, in the shape \"{first name}, can <real thing from the resume> for you\" - it must only claim what the resume supports, max 80 characters, no hype words, no emoji. " +
      "The email must open with who the candidate is, give 2-3 short impact points that map to the JD, and end with the value the candidate can provide plus a simple ask. " +
      "The dm is a LinkedIn message of AT MOST 300 characters INCLUDING spaces and newlines: one short pitch, no signature block. " +
      "Plain text only: no markdown, no code fences, no placeholders like [Name]. Sign the email with the candidate's first name.",
    prompt: [
      `CANDIDATE: ${candidate.name}`,
      `HEADLINE: ${candidate.headline ?? "not given"}`,
      `SUMMARY: ${candidate.summary ?? "not given"}`,
      `SKILLS: ${candidate.skills.join(", ") || "not given"}`,
      "",
      "RESUME HIGHLIGHTS (the only source of facts):",
      ...(highlights.length > 0 ? highlights : ["(none provided)"]),
      "",
      "WRITING SAMPLES (style only):",
      ...samples.map((sample, index) => `--- sample ${index + 1} ---\n${sample}`),
      "",
      `TARGET COMPANY: ${job.companyName}`,
      `ROLE: ${job.title} (${job.workMode})`,
      founder,
      `A FOUNDER EMAIL WAS FOUND: ${input.emailFound ? "yes" : "no"}`,
      "",
      "JOB DESCRIPTION:",
      job.description.slice(0, 3_000),
      "",
      "Write subject, body and dm. The subject is <= 80 characters, value-first, shaped like \"{first name}, can <real thing from the resume> for you\", and never claims anything the resume does not support. The body is 90-130 words with 2-3 impact points grounded in the resume highlights and relevant to the JD, ending with the value the candidate can provide. No invented numbers. The dm is <= 300 characters including whitespace.",
    ].join("\n"),
    schema: DRAFT_SCHEMA,
    maxOutputTokens: 1_800,
  });

  const draft = parseDraft(result);
  return draft
    ? { draft, generatedBy: "gemini" }
    : { draft: templateDraft(input), generatedBy: "template" };
}
