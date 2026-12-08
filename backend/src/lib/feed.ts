import type { CandidateProfile, JobPost } from "@prisma/client";
import { coreScore, affinityBonus } from "./scoring";
import { calibrationBonus, type PreferenceVector } from "./calibration";
import { geminiConfigured, geminiJson } from "./gemini";

/**
 * Feed ranking pipeline:
 *   1. deterministic score for every job (core fit + affinity + calibration)
 *   2. shortlist top 30
 *   3. Gemini reranks ONLY the shortlist (structured fields, no raw JD text)
 *   4. 80/20: on the first page, ~20% of slots are exploration picks from the
 *      lower part of the shortlist (diversity-first), interleaved evenly.
 * Gemini failing (or no key) simply skips steps 3-4's rerank: deterministic order.
 */

export type FeedJob = JobPost & {
  company: { id: string; name: string; companySize: string | null };
};

export interface MatchBreakdown {
  coreScore: number;
  affinityBonus: number;
  calibrationBonus: number;
  feedScore: number;
  geminiScore?: number;
  reason?: string;
}

export interface RankedEntry {
  jobId: string;
  companyId: string;
  /** INHOUSE postings are shown before scraped ones (the business fills its own jobs first). */
  source: 'INHOUSE' | 'SCRAPED';
  match: MatchBreakdown;
  exploration: boolean;
}

export interface RankingResult {
  entries: RankedEntry[]; // full ordered list
  geminiUsed: boolean;
  shortlistSize: number;
}

interface ScoredJob {
  job: FeedJob;
  core: number;
  affinity: number;
  calibration: number;
  feedScore: number;
}

const SHORTLIST_SIZE = 30;
const EXPLORATION_RATIO = 0.2;

/** 0 = posted directly on BestHire, 1 = scraped/imported. Sort ascending. */
const sourceTier = (source: string) => (source === "INHOUSE" ? 0 : 1);

function scoreJobs(
  profile: CandidateProfile,
  jobs: FeedJob[],
  positives: JobPost[],
  prefs: PreferenceVector,
): ScoredJob[] {
  const scored = profile as unknown as Parameters<typeof coreScore>[0];
  return jobs
    .map((job) => {
      const core = coreScore(scored, job);
      const affinity = affinityBonus(job, positives);
      const calibration = calibrationBonus(
        { companySize: job.company.companySize, salaryMax: job.salaryMax },
        prefs,
        profile.compMin,
      );
      return { job, core, affinity, calibration, feedScore: core + affinity + calibration };
    })
    .sort((a, b) => b.feedScore - a.feedScore || b.job.createdAt.getTime() - a.job.createdAt.getTime());
}

interface GeminiRanking {
  ranking: { jobId: string; score: number; reason: string }[];
}

async function geminiRerank(
  profile: CandidateProfile,
  prefs: PreferenceVector,
  shortlist: ScoredJob[],
): Promise<Map<string, { score: number; reason?: string }> | null> {
  if (!geminiConfigured() || shortlist.length < 2) return null;

  const candidate = {
    headline: profile.headline,
    summary: profile.summary,
    skills: profile.skills,
    yearsOfExperience: profile.yearsOfExperience,
    preferredWorkModes: profile.preferredWorkModes,
    location: profile.location,
    compMin: profile.compMin,
    compMax: profile.compMax,
  };
  const jobs = shortlist.map(({ job }) => ({
    id: job.id,
    title: job.title,
    skills: job.skills,
    niceToHaveSkills: job.niceToHaveSkills,
    workMode: job.workMode,
    location: job.location,
    salaryMin: job.salaryMin,
    salaryMax: job.salaryMax,
    experienceLevel: job.experienceLevel,
    experienceMin: job.experienceMin,
    experienceMax: job.experienceMax,
    companyName: job.company.name,
    companySize: job.company.companySize,
    requiresProof: Array.isArray(job.proofRequirements) && job.proofRequirements.length > 0,
  }));

  const result = await geminiJson<GeminiRanking>({
    system:
      "You rank job listings for a candidate. Use only the structured data provided. " +
      "Return every jobId exactly once, best match first. Never invent ids.",
    prompt: [
      "Candidate:",
      JSON.stringify(candidate),
      "Preferences derived from calibration:",
      JSON.stringify({
        companySizePreference: prefs.companySizePreference,
        compPriority: prefs.compPriority,
        willingToBuildProof: prefs.willingToBuildProof,
      }),
      "Jobs:",
      JSON.stringify(jobs),
      "Rank by relevance: skill overlap, seniority, work mode/location, compensation fit and the stated preferences.",
    ].join("\n"),
    schema: {
      type: "OBJECT",
      properties: {
        ranking: {
          type: "ARRAY",
          items: {
            type: "OBJECT",
            properties: {
              jobId: { type: "STRING" },
              score: { type: "NUMBER" },
              reason: { type: "STRING" },
            },
            required: ["jobId", "score", "reason"],
          },
        },
      },
      required: ["ranking"],
    },
    temperature: 0,
    maxOutputTokens: 4096,
    timeoutMs: 12_000,
  });
  if (!result || !Array.isArray(result.ranking)) return null;

  const validIds = new Set(shortlist.map((s) => s.job.id));
  const out = new Map<string, { score: number; reason?: string }>();
  for (const r of result.ranking) {
    if (!r || typeof r.jobId !== "string" || !validIds.has(r.jobId) || out.has(r.jobId)) continue;
    const score = Math.max(0, Math.min(100, Math.round(Number(r.score) || 0)));
    const reason = typeof r.reason === "string" ? r.reason.slice(0, 200) : undefined;
    out.set(r.jobId, { score, reason });
  }
  return out.size > 0 ? out : null;
}

/** Evenly spread exploration slots through the first page (1-based: 4, 8, 12, 16 for 20). */
function explorationPositions(limit: number, count: number): number[] {
  const positions: number[] = [];
  for (let i = 0; i < count; i++) {
    positions.push(Math.max(0, Math.round(((i + 1) * limit) / (count + 1)) - 1));
  }
  return [...new Set(positions)];
}

function interleaveExploration(ordered: RankedEntry[], limit: number): RankedEntry[] {
  if (ordered.length <= limit || limit < 5) return ordered;

  const exploreCount = Math.min(
    Math.max(1, Math.round(limit * EXPLORATION_RATIO)),
    Math.max(0, ordered.length - (limit - Math.round(limit * EXPLORATION_RATIO))),
  );
  if (exploreCount < 1) return ordered;

  const exploitCount = limit - exploreCount;
  const exploit = ordered.slice(0, exploitCount);
  const pool = ordered.slice(exploitCount);

  const exploitCompanies = new Set(exploit.map((e) => e.companyId));
  const pickedCompanies = new Set<string>();
  const picks = [...pool]
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => {
      const da =
        (exploitCompanies.has(a.entry.companyId) ? 0 : 1) + (pickedCompanies.has(a.entry.companyId) ? 0 : 1);
      const db =
        (exploitCompanies.has(b.entry.companyId) ? 0 : 1) + (pickedCompanies.has(b.entry.companyId) ? 0 : 1);
      return db - da || a.index - b.index;
    })
    .slice(0, exploreCount)
    .map((x) => x.entry);
  for (const p of picks) pickedCompanies.add(p.companyId);
  const pickedIds = new Set(picks.map((p) => p.jobId));

  const positions = explorationPositions(limit, picks.length);
  const page: RankedEntry[] = [];
  let exploitIdx = 0;
  let exploreIdx = 0;
  for (let slot = 0; slot < limit; slot++) {
    if (positions.includes(slot) && exploreIdx < picks.length) {
      page.push({ ...picks[exploreIdx], exploration: true });
      exploreIdx++;
    } else if (exploitIdx < exploit.length) {
      page.push(exploit[exploitIdx]);
      exploitIdx++;
    } else if (exploreIdx < picks.length) {
      page.push({ ...picks[exploreIdx], exploration: true });
      exploreIdx++;
    }
  }

  const rest = ordered.filter((e) => !pickedIds.has(e.jobId) && !page.some((p) => p.jobId === e.jobId));
  return [...page, ...rest];
}

export async function rankFeed(params: {
  profile: CandidateProfile;
  jobs: FeedJob[];
  positives: JobPost[];
  preferences: PreferenceVector;
  alreadyApplied: Set<string>;
}): Promise<RankingResult> {
  const { profile, jobs, positives, preferences, alreadyApplied } = params;
  const scored = scoreJobs(profile, jobs, positives, preferences);
  const shortlist = scored.slice(0, SHORTLIST_SIZE);

  const geminiScores = await geminiRerank(profile, preferences, shortlist);

  // Gemini order first (validated ids only), then any shortlist leftovers in deterministic order.
  let shortlistOrder = shortlist;
  if (geminiScores) {
    const ranked = shortlist
      .filter((s) => geminiScores.has(s.job.id))
      .sort((a, b) => (geminiScores.get(b.job.id)?.score ?? 0) - (geminiScores.get(a.job.id)?.score ?? 0));
    const rankedIds = new Set(ranked.map((r) => r.job.id));
    shortlistOrder = [...ranked, ...shortlist.filter((s) => !rankedIds.has(s.job.id))];
  }
  const ordered: RankedEntry[] = [...shortlistOrder, ...scored.slice(SHORTLIST_SIZE)]
    // In-house postings first (stable: keeps score order inside each tier).
    .sort((a, b) => sourceTier(a.job.source) - sourceTier(b.job.source))
    .map((s) => {
      const gem = geminiScores?.get(s.job.id);
      return {
        jobId: s.job.id,
        companyId: s.job.companyId,
        source: s.job.source,
        match: {
          coreScore: s.core,
          affinityBonus: s.affinity,
          calibrationBonus: s.calibration,
          feedScore: s.feedScore,
          ...(gem ? { geminiScore: gem.score, reason: gem.reason } : {}),
        },
        exploration: false,
      };
    });

  return {
    entries: ordered,
    geminiUsed: Boolean(geminiScores),
    shortlistSize: shortlist.length,
  };
}

/** Applies the 80/20 exploration interleave to the first page of an ordered ranking. */
export function pageEntries(ordered: RankedEntry[], limit: number): RankedEntry[] {
  const page = interleaveExploration(ordered, limit);
  // Exploration never jumps the in-house block: keep the business priority, and
  // keep the relative order (fit) inside each tier.
  return [...page].sort((a, b) => sourceTier(a.source) - sourceTier(b.source));
}
