/**
 * Pure outreach helpers: shared types, LLM-output validation and the
 * deterministic fallbacks. No network, config or DB imports, so they can be
 * unit-tested on their own.
 */

export interface OutreachJob {
  title: string;
  description: string;
  skills: string[];
  niceToHaveSkills: string[];
  workMode: string;
  companyName: string;
}

export interface ProofIdea {
  title: string;
  /** The JD line (or company/profile detail) this idea came from. */
  source: string;
  /** True when `source` is an inference, not an explicit JD requirement. */
  inferred: boolean;
  whyItFits: string;
  skills: string[];
  steps: string[];
  deliverable: string;
}

export interface OutreachDraft {
  subject: string;
  body: string;
  /** LinkedIn message, at most LINKEDIN_DM_MAX characters including whitespace. */
  dm: string;
}

export const LINKEDIN_DM_MAX = 300;

/** Trims a DM to the LinkedIn limit, cutting at a word boundary when possible. */
export function clampDm(value: string): string {
  const clean = value.trim();
  if (clean.length <= LINKEDIN_DM_MAX) return clean;
  const cut = clean.slice(0, LINKEDIN_DM_MAX);
  const lastSpace = cut.lastIndexOf(' ');
  return (lastSpace > LINKEDIN_DM_MAX - 40 ? cut.slice(0, lastSpace) : cut).trimEnd();
}

export interface DraftInput {
  candidate: {
    name: string;
    headline: string | null;
    summary: string | null;
    skills: string[];
    experiences?: { title?: string; company?: string; description?: string }[];
  };
  samples: string[];
  job: OutreachJob;
  founderName: string | null;
  emailFound: boolean;
}

export const PROOF_IDEA_COUNT = 3;

function stringList(value: unknown, max: number): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((entry): entry is string => typeof entry === "string")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .slice(0, max);
}

/** Keeps only complete, plausible ideas; returns null unless all three survive. */
export function parseProofIdeas(value: unknown): ProofIdea[] | null {
  if (!value || typeof value !== "object") return null;
  const raw = (value as { ideas?: unknown }).ideas;
  if (!Array.isArray(raw)) return null;

  const ideas: ProofIdea[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const entry = item as Record<string, unknown>;
    const title = typeof entry.title === "string" ? entry.title.trim() : "";
    const whyItFits = typeof entry.whyItFits === "string" ? entry.whyItFits.trim() : "";
    const deliverable = typeof entry.deliverable === "string" ? entry.deliverable.trim() : "";
    const rawSource = typeof entry.source === "string" ? entry.source.trim() : "";
    const steps = stringList(entry.steps, 8);
    if (!title || !whyItFits || !deliverable || steps.length < 2) continue;
    ideas.push({
      title,
      // An unsourced idea is an inference by definition - never claim it is from the JD.
      source: rawSource || "Inferred from the company profile and role details",
      inferred: rawSource ? entry.inferred === true : true,
      whyItFits,
      skills: stringList(entry.skills, 8),
      steps,
      deliverable,
    });
    if (ideas.length === PROOF_IDEA_COUNT) break;
  }
  return ideas.length === PROOF_IDEA_COUNT ? ideas : null;
}

/** Keeps only a real, plain-text draft. */
export function parseDraft(value: unknown): OutreachDraft | null {
  if (!value || typeof value !== "object") return null;
  const entry = value as Record<string, unknown>;
  const subject = typeof entry.subject === "string" ? entry.subject.trim() : "";
  const body = typeof entry.body === "string" ? entry.body.trim() : "";
  const dm = typeof entry.dm === "string" ? entry.dm.trim() : "";
  if (!subject || body.length < 40 || !dm) return null;
  return { subject, body, dm: clampDm(dm) };
}

/**
 * The shortest JD sentence that mentions the skill, for the "source" line.
 * Falls back to the skill list when the description never names it.
 */
function jdSourceFor(job: OutreachJob, skill: string): string {
  const sentence = job.description
    .split(/(?<=[.!?])\s+/)
    .map((part) => part.trim())
    .find((part) => part.toLowerCase().includes(skill.toLowerCase()));
  return sentence ? sentence.slice(0, 240) : `The JD lists ${skill}`;
}

/**
 * Deterministic proof ideas: one per JD skill, with a build outline. Used when
 * Gemini is not configured or returns something unusable.
 */
export function proofIdeasFromJob(job: OutreachJob, candidateSkills: string[] = []): ProofIdea[] {
  const jobSkills = [...new Set([...job.skills, ...job.niceToHaveSkills])].filter(Boolean);
  const pool = [...new Set([...jobSkills, ...candidateSkills])].filter(Boolean);
  const picks = Array.from({ length: PROOF_IDEA_COUNT }, (_, index) => pool[index] ?? "the core stack");
  const angles = [
    {
      title: (skill: string) => `A tiny ${skill} service that mirrors the JD`,
      why: (skill: string) => `The role asks for ${skill}; a working slice is stronger proof than a claim.`,
      deliverable: (skill: string) => `A public repo with a runnable ${skill} demo and a short README.`,
    },
    {
      title: (skill: string) => `${skill} edge cases, handled`,
      why: (skill: string) => `Shows you can take ${skill} past the happy path the JD cares about.`,
      deliverable: (skill: string) => `A test-covered ${skill} module plus a before/after write-up.`,
    },
    {
      title: (skill: string) => `Instrument a ${skill} workflow`,
      why: (skill: string) => `Matches the JD's emphasis on ${skill} and shows you can measure it.`,
      deliverable: (skill: string) => `A small dashboard or CLI that reports real numbers from the demo.`,
    },
  ];

  return picks.map((skill, index) => {
    const angle = angles[index] ?? angles[0]!;
    const fromJob = jobSkills.includes(skill);
    return {
      title: angle.title(skill),
      source: fromJob
        ? jdSourceFor(job, skill)
        : `Inferred from the company profile and your ${skill} experience`,
      inferred: !fromJob,
      whyItFits: angle.why(skill),
      skills: [skill, ...job.skills.filter((entry) => entry !== skill).slice(0, 2)],
      steps: [
        `Pick one concrete problem from the "${job.title}" JD that ${skill} would solve.`,
        `Build the smallest working slice with ${skill}.`,
        "Add one test or benchmark that proves it works.",
        "Write a README: the problem, your approach, how to run it.",
        "Publish it and attach the link to your application.",
      ],
      deliverable: angle.deliverable(skill),
    };
  });
}

/** Deterministic cold email + DM, used when Gemini is not configured or fails. */
export function templateDraft(input: DraftInput): OutreachDraft {
  const first = input.candidate.name.trim().split(/\s+/)[0] || "there";
  const founderFirst = input.founderName?.trim().split(/\s+/)[0];
  const skill = input.job.skills[0] ?? input.candidate.skills[0] ?? "engineering";
  const latest = input.candidate.experiences?.[0];
  const strength =
    input.candidate.skills.slice(0, 2).join(" + ") || input.candidate.headline || "engineering";
  // Value-first subject, grounded in the candidate's real strengths.
  const subject = `${first}, ${strength} for ${input.job.companyName}`.slice(0, 80);
  // The title already names the company for scraped roles ("Open role at X").
  const rolePhrase = input.job.title
    .toLowerCase()
    .includes(input.job.companyName.toLowerCase())
    ? input.job.title
    : `${input.job.title} opening at ${input.job.companyName}`;

  // Only real profile facts, reframed as impact points.
  const firstSentence = (text: string) => {
    const sentence = text.split(/(?<=[.!?])\s/)[0]?.trim() ?? "";
    if (sentence.length <= 140) return sentence;
    const cut = sentence.slice(0, 140);
    return `${cut.slice(0, cut.lastIndexOf(" "))}…`;
  };
  const points = [
    latest?.title
      ? `${latest.title}${latest.company ? ` at ${latest.company}` : ""}${
          latest.description
            ? ` - ${firstSentence(latest.description)}`
            : " - the same shape of work this role needs."
        }`
      : null,
    input.candidate.skills.length > 0
      ? `Hands-on with ${input.candidate.skills.slice(0, 3).join(", ")}.`
      : null,
  ]
    .filter((point): point is string => Boolean(point))
    .slice(0, 3);

  const sampleLine =
    skill && skill !== "engineering"
      ? `I can put together a small sample in ${skill} mapped to your JD before we talk - you'd see the work, not just a claim.`
      : "I can put together a small sample mapped to your JD before we talk - you'd see the work, not just a claim.";

  const body = [
    founderFirst ? `Hi ${founderFirst},` : "Hi there,",
    "",
    `I'm ${input.candidate.name}, ${input.candidate.headline ?? "an engineer"}. I'm reaching out about the ${rolePhrase}.`,
    ...(points.length > 0 ? ["", "What I'd bring:", ...points.map((point) => `- ${point}`)] : []),
    "",
    sampleLine,
    "",
    "Worth a quick chat?",
    "",
    `Best,\n${first}`,
  ].join("\n");

  const dm = clampDm(
    `Hi ${founderFirst ?? "there"} - I'm ${first}, ${input.candidate.headline ?? "an engineer"}. Saw the ${rolePhrase}. ${
      input.candidate.skills.slice(0, 2).join(" + ") || "Relevant stack"
    } in hand; happy to send a small proof mapped to your JD. Open to a quick chat?`,
  );

  return { subject, body, dm };
}
