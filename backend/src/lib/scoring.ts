/**
 * Pure scoring + prefill logic (no DB access) so it can be unit-tested.
 *
 * Core score (0–100) — how well a candidate matches a job's stated requirements:
 *   required skills ......... 50
 *   nice-to-have skills ..... 10
 *   work mode + location .... 20
 *   compensation overlap .... 20
 * Missing data on either side is scored as neutral (half of that component),
 * never as a hard zero — PoC profiles are often incomplete.
 *
 * Proof bonus — deliberately smaller than a core-fit gap, so proof boosts a
 * good match to the top without leapfrogging a perfect core fit:
 *   relevant proof (tagged to a required skill / requirement) ... +15
 *   any other real proof link ................................. +5
 */

export interface ScoreCandidate {
  skills: string[];
  preferredWorkModes?: string[] | null;
  location?: string | null;
  compMin?: number | null;
  compMax?: number | null;
  yearsOfExperience?: number | null;
}

export interface ScoreJob {
  skills: string[];
  niceToHaveSkills?: string[] | null;
  /** Guessed skills used when there is no JD; scored at a discount. */
  inferredSkills?: string[] | null;
  workMode: string;
  location?: string | null;
  salaryMin?: number | null;
  salaryMax?: number | null;
  experienceMin?: number | null;
  experienceMax?: number | null;
}

export interface ScoreProof {
  skills: string[];
  type?: string | null;
}

export interface ProofRequirement {
  skill?: string | null;
  type?: string | null;
  description?: string | null;
  required?: boolean | null;
}

const norm = (s: string) => s.trim().toLowerCase();
const normSet = (arr: string[] | null | undefined) => new Set((arr ?? []).map(norm).filter(Boolean));

/**
 * Whether a candidate's years of experience falls inside a job's preferred range.
 * Unknown on either side is a pass: we never hide a job we cannot judge.
 * A missing max means "min and up"; a missing min means "up to max".
 */
export function experienceInRange(
  years: number | null | undefined,
  min: number | null | undefined,
  max: number | null | undefined,
): boolean {
  if (years == null || (min == null && max == null)) return true;
  if (min != null && years < min) return false;
  if (max != null && years > max) return false;
  return true;
}

function overlapCount(a: Set<string>, b: Set<string>): number {
  let n = 0;
  for (const x of a) if (b.has(x)) n++;
  return n;
}

export function coreScore(candidate: ScoreCandidate, job: ScoreJob): number {
  const candSkills = normSet(candidate.skills);
  const required = normSet(job.skills);
  const nice = normSet(job.niceToHaveSkills);

  // Skills: 50 required + 10 nice-to-have. With no JD, inferred skills stand in
  // for the required ones but only earn up to 40 - they are guesses, not a JD.
  let skillsScore = 0;
  const inferred = normSet(job.inferredSkills);
  if (required.size > 0) {
    skillsScore += (overlapCount(candSkills, required) / required.size) * 50;
  } else if (inferred.size > 0) {
    skillsScore += (overlapCount(candSkills, inferred) / inferred.size) * 40;
  } else {
    skillsScore += 50;
  }
  skillsScore += nice.size === 0 ? 10 : (overlapCount(candSkills, nice) / nice.size) * 10;

  // Work mode + location: 20
  let modeScore = 0;
  const modes = normSet(candidate.preferredWorkModes);
  if (modes.size === 0) modeScore += 10; // no preference stated -> neutral half of 20's mode half
  else if (modes.has(norm(job.workMode))) modeScore += 15;
  // else 0 — stated a preference and this job is not it

  let locationScore = 0;
  if (norm(job.workMode) === "remote") {
    locationScore = 5;
  } else if (candidate.location && job.location) {
    const c = norm(candidate.location);
    const j = norm(job.location);
    locationScore = c === j || c.includes(j) || j.includes(c) ? 5 : 0;
  } else {
    locationScore = 2.5; // unknown on one side -> neutral
  }
  const modeLocScore = modeScore + locationScore;

  // Compensation overlap: 20
  let compScore = 10; // neutral when either side is unstated
  const cMin = candidate.compMin ?? null;
  const cMax = candidate.compMax ?? null;
  const jMin = job.salaryMin ?? null;
  const jMax = job.salaryMax ?? null;
  if (cMin != null && jMax != null) {
    if (cMin <= jMax && (cMax == null || jMin == null || cMax >= jMin)) {
      compScore = 20; // ranges overlap
    } else if (jMax > 0) {
      // Candidate's floor is above the job's ceiling (or fully below its floor):
      // decay proportionally to the gap so near-misses still score.
      const gapRatio = cMin > jMax ? (cMin - jMax) / jMax : 0.25;
      compScore = Math.max(0, 20 - gapRatio * 100);
    }
  }

  return Math.max(0, Math.min(100, Math.round(skillsScore + modeLocScore + compScore)));
}

/** True when at least one proof is tagged with a skill this job requires (or a required proof requirement). */
export function hasRelevantProof(job: ScoreJob, proofs: ScoreProof[], requirements?: ProofRequirement[] | null): boolean {
  if (proofs.length === 0) return false;
  const wanted = new Set<string>();
  for (const s of job.skills ?? []) wanted.add(norm(s));
  for (const r of requirements ?? []) if (r.skill) wanted.add(norm(r.skill));
  return proofs.some((p) => (p.skills ?? []).some((s) => wanted.has(norm(s))));
}

export function proofBonus(job: ScoreJob, proofs: ScoreProof[], requirements?: ProofRequirement[] | null): number {
  if (proofs.length === 0) return 0;
  return hasRelevantProof(job, proofs, requirements) ? 15 : 5;
}

export function priorityScore(core: number, bonus: number): number {
  return Math.max(0, Math.min(100, core + bonus));
}

// ---------------------------------------------------------------------------
// Fit explanation: level + the "why" shown on job cards and the apply screen.
// ---------------------------------------------------------------------------

export type FitLevel = "STRONG" | "MEDIUM" | "LOW";

export interface FitExplanation {
  score: number;
  level: FitLevel;
  matchedSkills: string[];
  missingSkills: string[];
  matchedNiceToHave: string[];
  missingNiceToHave: string[];
  reasons: string[];
  gaps: string[];
}

export function fitLevel(score: number): FitLevel {
  return score >= 80 ? "STRONG" : score >= 40 ? "MEDIUM" : "LOW";
}

export function explainFit(candidate: ScoreCandidate, job: ScoreJob): FitExplanation {
  const candSkills = normSet(candidate.skills);
  const matchedSkills = (job.skills ?? []).filter((s) => candSkills.has(norm(s)));
  const missingSkills = (job.skills ?? []).filter((s) => !candSkills.has(norm(s)));
  const matchedNiceToHave = (job.niceToHaveSkills ?? []).filter((s) => candSkills.has(norm(s)));
  const missingNiceToHave = (job.niceToHaveSkills ?? []).filter((s) => !candSkills.has(norm(s)));
  const inferredSkills = job.inferredSkills ?? [];
  const matchedInferred = inferredSkills.filter((s) => candSkills.has(norm(s)));
  const missingInferred = inferredSkills.filter((s) => !candSkills.has(norm(s)));

  const score = coreScore(candidate, job);
  const reasons: string[] = [];
  const gaps: string[] = [];

  if ((job.skills ?? []).length > 0) {
    if (matchedSkills.length > 0) {
      reasons.push(`Matches ${matchedSkills.length}/${job.skills.length} required skills`);
    }
    if (missingSkills.length > 0) {
      gaps.push(`Missing required skills: ${missingSkills.join(", ")}`);
    }
  } else if (inferredSkills.length > 0) {
    // No JD: be explicit that the fit is an estimate, never "no skills required".
    reasons.push(`No JD yet - fit estimated from ${inferredSkills.length} inferred skills`);
    if (matchedInferred.length > 0) {
      reasons.push(`Matches ${matchedInferred.length}/${inferredSkills.length} inferred skills: ${matchedInferred.join(", ")}`);
    }
    if (missingInferred.length > 0) {
      gaps.push(`Likely expected (inferred, not from a JD): ${missingInferred.join(", ")}`);
    }
  } else {
    reasons.push("No specific skills required");
  }
  if (matchedNiceToHave.length > 0) {
    reasons.push(`Bonus skills you have: ${matchedNiceToHave.join(", ")}`);
  }

  const modes = normSet(candidate.preferredWorkModes);
  if (modes.size > 0) {
    if (modes.has(norm(job.workMode))) {
      reasons.push(`${job.workMode} matches your work-mode preference`);
    } else {
      gaps.push(`You prefer ${(candidate.preferredWorkModes ?? []).join("/")} but this role is ${job.workMode}`);
    }
  }

  if (norm(job.workMode) === "remote") {
    reasons.push("Remote role");
  } else if (candidate.location && job.location) {
    const c = norm(candidate.location);
    const j = norm(job.location);
    if (c === j || c.includes(j) || j.includes(c)) {
      reasons.push(`Location matches (${job.location})`);
    } else {
      gaps.push(`Role is in ${job.location}, you're in ${candidate.location}`);
    }
  }

  if (candidate.compMin != null && job.salaryMax != null) {
    if (candidate.compMin <= job.salaryMax) {
      reasons.push("Compensation range overlaps your expectation");
    } else {
      gaps.push(`Top of range (${job.salaryMax}) is below your minimum (${candidate.compMin})`);
    }
  }

  if (candidate.yearsOfExperience != null && (job.experienceMin != null || job.experienceMax != null)) {
    const range = `${job.experienceMin ?? 0}–${job.experienceMax ?? "any"}`;
    if (experienceInRange(candidate.yearsOfExperience, job.experienceMin, job.experienceMax)) {
      reasons.push(`Your ${candidate.yearsOfExperience} yrs fits the preferred ${range} yrs`);
    } else {
      gaps.push(`Preferred experience ${range} yrs, you have ${candidate.yearsOfExperience}`);
    }
  }

  return {
    score,
    level: fitLevel(score),
    matchedSkills,
    missingSkills,
    matchedNiceToHave,
    missingNiceToHave,
    reasons,
    gaps,
  };
}

/**
 * Affinity from past positive signals (feed YES / onboarding choices): how similar
 * is this job to jobs the candidate has already said yes to? Capped at +10 so early
 * choices nudge the feed without trapping the candidate in a filter bubble, and it
 * can never override a core-fit gap in required skills.
 */
export function affinityBonus(target: ScoreJob, positiveJobs: ScoreJob[]): number {
  if (positiveJobs.length === 0) return 0;
  const targetSkills = normSet(target.skills);
  let best = 0;
  for (const pos of positiveJobs) {
    const posSkills = normSet(pos.skills);
    const skillPart =
      targetSkills.size === 0 || posSkills.size === 0
        ? 3.5
        : (overlapCount(targetSkills, posSkills) / targetSkills.size) * 7;
    const modePart = norm(pos.workMode) === norm(target.workMode) ? 3 : 0;
    best = Math.max(best, skillPart + modePart);
  }
  return Math.min(10, Math.round(best));
}

// ---------------------------------------------------------------------------
// One-click apply prefill: what does this job need that the profile doesn't have?
// ---------------------------------------------------------------------------

export interface CustomQuestion {
  key: string;
  label: string;
  type?: string;
  required?: boolean;
  options?: string[];
}

export interface ApplicationRequirements {
  requiredFields?: string[];
  customQuestions?: CustomQuestion[];
}

export interface PrefillProfile {
  [key: string]: unknown;
  skills?: string[] | null;
  preferredWorkModes?: string[] | null;
  headline?: string | null;
  summary?: string | null;
  location?: string | null;
  compMin?: number | null;
  compMax?: number | null;
  graduationStatus?: string | null;
  graduationYear?: number | null;
  yearsOfExperience?: number | null;
  noticePeriod?: string | null;
  phone?: string | null;
  githubUrl?: string | null;
  linkedinUrl?: string | null;
  portfolioUrl?: string | null;
  resumeUrl?: string | null;
  resumeTextUrl?: string | null;
  extraContext?: string | null;
  links?: { githubUrl?: string | null; linkedinUrl?: string | null; portfolioUrl?: string | null } | null;
}

/** Canonical profile-field lookup, incl. aliases companies commonly use in requiredFields. */
export function profileFieldValue(profile: PrefillProfile, key: string): unknown {
  const links = profile.links ?? {};
  switch (key) {
    case "headline":
      return profile.headline;
    case "summary":
      return profile.summary;
    case "skills":
      return profile.skills && profile.skills.length > 0 ? profile.skills : undefined;
    case "location":
      return profile.location;
    case "preferredWorkModes":
    case "workMode":
    case "work-mode":
      return profile.preferredWorkModes && profile.preferredWorkModes.length > 0
        ? profile.preferredWorkModes
        : undefined;
    case "compMin":
    case "salaryExpectation":
    case "expectedSalary":
    case "compensation":
      return profile.compMin ?? profile.compMax ?? undefined;
    case "compMax":
      return profile.compMax ?? undefined;
    case "graduationStatus":
    case "graduated":
      return profile.graduationStatus;
    case "graduationYear":
      return profile.graduationYear;
    case "yearsOfExperience":
    case "experience":
      return profile.yearsOfExperience;
    case "noticePeriod":
      return profile.noticePeriod;
    case "phone":
      return profile.phone;
    case "githubUrl":
    case "github":
      return links.githubUrl ?? profile.githubUrl;
    case "linkedinUrl":
    case "linkedin":
      return links.linkedinUrl ?? profile.linkedinUrl;
    case "portfolioUrl":
    case "portfolio":
      return links.portfolioUrl ?? profile.portfolioUrl;
    case "resumeUrl":
    case "resume":
      return profile.resumeUrl ?? profile.resumeTextUrl;
    case "extraContext":
      return profile.extraContext;
    default:
      return profile[key];
  }
}

const isEmpty = (v: unknown): boolean =>
  v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);

export interface MissingField {
  field: string;
  label: string;
  type: "PROFILE_FIELD" | "CUSTOM_QUESTION";
  questionType?: string;
  options?: string[];
}

const FIELD_LABELS: Record<string, string> = {
  headline: "Headline",
  summary: "Short summary",
  skills: "Skills",
  location: "Location",
  preferredWorkModes: "Work-mode preference (Remote/Hybrid/Onsite)",
  workMode: "Work-mode preference (Remote/Hybrid/Onsite)",
  compMin: "Compensation expectation (annual)",
  salaryExpectation: "Salary expectation (annual)",
  expectedSalary: "Salary expectation (annual)",
  compMax: "Compensation expectation — upper bound (annual)",
  graduationStatus: "Graduation status",
  graduationYear: "Graduation year",
  yearsOfExperience: "Years of experience",
  noticePeriod: "Notice period",
  phone: "Phone number",
  githubUrl: "GitHub URL",
  linkedinUrl: "LinkedIn URL",
  portfolioUrl: "Portfolio URL",
  resumeUrl: "Resume URL",
  extraContext: "Anything else you'd like us to know",
};

/**
 * Fields this job still needs from the candidate: required profile fields that are
 * absent from the profile, plus required custom questions with no answer yet.
 * Anything already on the profile is prefilled silently — never re-asked.
 */
export function computeMissing(
  profile: PrefillProfile,
  requirements: ApplicationRequirements | null | undefined,
  answers: Record<string, unknown> = {},
): MissingField[] {
  const missing: MissingField[] = [];
  const requiredFields = requirements?.requiredFields ?? [];
  for (const field of requiredFields) {
    const fromAnswers = answers[field];
    const fromProfile = profileFieldValue(profile, field);
    if (isEmpty(fromAnswers) && isEmpty(fromProfile)) {
      missing.push({
        field,
        label: FIELD_LABELS[field] ?? field,
        type: "PROFILE_FIELD",
      });
    }
  }

  const customQuestions = requirements?.customQuestions ?? [];
  for (const q of customQuestions) {
    if (!q.required) continue;
    const fromAnswers = answers[q.key];
    const fromProfile = profileFieldValue(profile, q.key);
    if (isEmpty(fromAnswers) && isEmpty(fromProfile)) {
      missing.push({
        field: q.key,
        label: q.label ?? q.key,
        type: "CUSTOM_QUESTION",
        questionType: q.type ?? "TEXT",
        options: q.options,
      });
    }
  }

  return missing;
}

/** Prefilled values for every field the job asks about that the profile already has. */
export function computePrefilled(
  profile: PrefillProfile,
  requirements: ApplicationRequirements | null | undefined,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const keys = new Set<string>([
    ...(requirements?.requiredFields ?? []),
    ...(requirements?.customQuestions ?? []).map((q) => q.key),
  ]);
  for (const key of keys) {
    const value = profileFieldValue(profile, key);
    if (!isEmpty(value)) out[key] = value;
  }
  return out;
}

/** Required proof requirements not satisfied by the selected proofs. */
export function unsatisfiedProofRequirements(
  requirements: ProofRequirement[] | null | undefined,
  selectedProofs: ScoreProof[],
): ProofRequirement[] {
  const required = (requirements ?? []).filter((r) => r.required);
  if (required.length === 0) return [];
  const proofSkills = new Set(selectedProofs.flatMap((p) => (p.skills ?? []).map(norm)));
  const proofTypes = new Set(selectedProofs.map((p) => norm(p.type ?? "")));
  return required.filter((r) => {
    if (r.skill && proofSkills.has(norm(r.skill))) return false;
    if (r.type && proofTypes.has(norm(r.type))) return false;
    if (!r.skill && !r.type) return selectedProofs.length > 0 ? false : true;
    return true;
  });
}
