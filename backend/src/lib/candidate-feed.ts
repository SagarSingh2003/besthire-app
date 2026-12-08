import type { CandidateProfile } from "@prisma/client";
import { prisma } from "./prisma";
import { explainFit, experienceInRange } from "./scoring";
import { profileForScoring } from "./helpers";
import { derivePreferences, type CalibrationTestKey } from "./calibration";
import { rankFeed, pageEntries, type FeedJob } from "./feed";
import { cacheKey, getCached, setCached } from "./feed-cache";
import { withSalaryLpm } from "./salary";

export async function positiveJobs(candidateId: string) {
  const interests = await prisma.candidateInterest.findMany({
    where: { candidateId, decision: "YES" },
    include: { job: true },
  });
  return interests.map((i) => i.job);
}

/**
 * The matched feed page: deterministic score -> Gemini rerank -> 80/20
 * exploration. Shared by GET /candidate/feed and the chat agent's job search.
 * `source` narrows the pool to in-house or scraped postings before ranking, so
 * a filtered search still returns the best matches, not everything. `minFit`
 * keeps only roles scoring at or above it ("show jobs that fit me").
 */
export async function buildCandidateFeed(
  profile: CandidateProfile,
  page: number,
  limit: number,
  source?: "INHOUSE" | "SCRAPED",
  minFit?: number,
) {
  const [jobs, noInterests, positives, applied, calibrationRows] = await Promise.all([
    prisma.jobPost.findMany({
      where: { status: "PUBLISHED", ...(source ? { source } : {}) },
      include: { company: { select: { id: true, name: true, companySize: true } } },
      take: 500,
      orderBy: { createdAt: "desc" },
    }),
    prisma.candidateInterest.findMany({
      where: { candidateId: profile.id, source: "FEED", decision: "NO" },
      select: { jobId: true },
    }),
    positiveJobs(profile.id),
    prisma.application.findMany({ where: { candidateId: profile.id }, select: { jobId: true } }),
    prisma.calibrationResponse.findMany({ where: { candidateId: profile.id } }),
  ]);

  const preferences = derivePreferences(
    calibrationRows.map((r) => ({ testKey: r.testKey as CalibrationTestKey, choice: r.choice })),
  );
  const excluded = new Set(noInterests.map((i) => i.jobId));
  const appliedSet = new Set(applied.map((a) => a.jobId));
  const eligible = jobs.filter((j) => {
    if (excluded.has(j.id)) return false;
    // Opt-in pay floor: hide jobs whose posted maximum is below the candidate's
    // minimum. Jobs without a salary stay (we cannot judge them).
    if (
      profile.hideBelowComp &&
      profile.compMin != null &&
      j.salaryMax != null &&
      j.salaryMax < profile.compMin
    ) {
      return false;
    }
    // Experience filter: jobs with a stated preferred range that excludes the
    // candidate are hidden. Jobs without a range stay (we cannot judge them).
    if (!experienceInRange(profile.yearsOfExperience, j.experienceMin, j.experienceMax)) {
      return false;
    }
    return true;
  }) as FeedJob[];

  const calibrationUpdatedAt = calibrationRows.reduce<Date | null>(
    (max, r) => (max && max > r.updatedAt ? max : r.updatedAt),
    null,
  );
  const key = `${cacheKey(profile.id, profile.updatedAt, calibrationUpdatedAt)}:${source ?? "ANY"}`;
  type Cached = { ranking: Awaited<ReturnType<typeof rankFeed>> };
  let ranking = getCached<Cached>(key)?.ranking;
  const cached = Boolean(ranking);
  if (!ranking) {
    ranking = await rankFeed({
      profile,
      jobs: eligible,
      positives,
      preferences,
      alreadyApplied: appliedSet,
    });
    setCached(key, { ranking });
  }

  const byId = new Map(eligible.map((j) => [j.id, j]));
  const ordered = page === 1 ? pageEntries(ranking.entries, limit) : ranking.entries;
  const scoredProfile = profileForScoring(profile);
  const matched = ordered
    .map((entry) => {
      const job = byId.get(entry.jobId);
      if (!job) return null;
      return {
        job: withSalaryLpm(job),
        match: entry.match,
        fit: explainFit(scoredProfile, job),
        exploration: entry.exploration,
        alreadyApplied: appliedSet.has(entry.jobId),
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    // Optional floor for "jobs that fit me" requests: keep only real matches.
    .filter((x) => minFit === undefined || x.fit.score >= minFit);
  const items = matched.slice((page - 1) * limit, page * limit);

  return {
    items,
    page,
    limit,
    total: matched.length,
    meta: {
      geminiUsed: ranking.geminiUsed,
      cached,
      shortlistSize: ranking.shortlistSize,
      calibration: preferences,
    },
  };
}
