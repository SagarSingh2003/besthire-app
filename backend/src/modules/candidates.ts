import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireRole, getUser } from "../lib/auth";
import { badRequest, notFound } from "../lib/errors";
import { requireCandidateProfile, pagination, profileForScoring } from "../lib/helpers";
import { coreScore, affinityBonus, explainFit, computeMissing, computePrefilled, unsatisfiedProofRequirements } from "../lib/scoring";
import type { ApplicationRequirements, ProofRequirement } from "../lib/scoring";
import { invalidateCandidate } from "../lib/feed-cache";
import { withSalaryLpm } from "../lib/salary";
import { deriveProofSkills, deriveProofType } from "../lib/proofs";
import { buildCandidateFeed, positiveJobs } from "../lib/candidate-feed";

const candidateOnly = requireRole("CANDIDATE");

const profileUpdateSchema = z
  .object({
    headline: z.string().max(200).nullable().optional(),
    summary: z.string().max(5000).nullable().optional(),
    // Pasted content the candidate wrote; used only to mimic their voice.
    writingSamples: z.array(z.string().trim().min(1).max(5000)).max(5).optional(),
    skills: z.array(z.string().min(1).max(60)).max(100).optional(),
    location: z.string().max(200).nullable().optional(),
    preferredWorkModes: z.array(z.enum(["REMOTE", "HYBRID", "ONSITE"])).max(3).optional(),
    compMin: z.number().int().nonnegative().max(2_000_000_000).nullable().optional(),
    compMax: z.number().int().nonnegative().max(2_000_000_000).nullable().optional(),
    hideBelowComp: z.boolean().optional(),
    graduationStatus: z.string().max(60).nullable().optional(),
    graduationYear: z.number().int().min(1950).max(2100).nullable().optional(),
    yearsOfExperience: z.number().min(0).max(80).nullable().optional(),
    noticePeriod: z.string().max(100).nullable().optional(),
    githubUrl: z.string().url().nullable().optional(),
    linkedinUrl: z.string().url().nullable().optional(),
    portfolioUrl: z.string().url().nullable().optional(),
    resumeUrl: z.string().url().nullable().optional(),
    phone: z.string().max(40).nullable().optional(),
    whatsappOptIn: z.boolean().optional(),
    extraContext: z.string().max(5000).nullable().optional(),
    experiences: z.array(z.record(z.unknown())).nullable().optional(),
    educations: z.array(z.record(z.unknown())).nullable().optional(),
  })
  .strict();

const proofCreateSchema = z
  .object({
    url: z.string().url(),
    description: z.string().min(1).max(300),
  })
  .strict();
const proofUpdateSchema = proofCreateSchema.partial().strict();

const interestSchema = z.object({
  jobId: z.string().min(1),
  decision: z.enum(["YES", "NO"]),
});

const onboardingChoiceSchema = z.object({
  jobAId: z.string().min(1),
  jobBId: z.string().min(1),
  selected: z.enum(["A", "B", "NEITHER", "BOTH"]),
});

type ProfileLike = Awaited<ReturnType<typeof requireCandidateProfile>>;

function completenessOf(profile: ProfileLike) {
  const checks: { field: string; label: string; ok: boolean }[] = [
    { field: "headline", label: "Headline", ok: !!profile.headline },
    { field: "summary", label: "Short summary", ok: !!profile.summary },
    { field: "skills", label: "At least one skill", ok: profile.skills.length > 0 },
    { field: "location", label: "Location", ok: !!profile.location },
    { field: "preferredWorkModes", label: "Work-mode preference", ok: profile.preferredWorkModes.length > 0 },
    { field: "compMin", label: "Compensation expectation", ok: profile.compMin != null || profile.compMax != null },
    { field: "links", label: "GitHub or portfolio link", ok: !!(profile.githubUrl || profile.portfolioUrl) },
    { field: "resume", label: "Resume (upload or link)", ok: !!(profile.resumeUrl || profile.resumeObjectKey) },
  ];
  const passed = checks.filter((c) => c.ok).length;
  return {
    percent: Math.round((passed / checks.length) * 100),
    complete: passed === checks.length,
    missing: checks.filter((c) => !c.ok).map(({ field, label }) => ({ field, label })),
  };
}

async function onboardingMatches(candidateId: string, profile: ProfileLike, take = 3) {
  const [decided, applied, positives] = await Promise.all([
    prisma.candidateInterest.findMany({
      where: { candidateId, source: "ONBOARDING_CHOICE" },
      select: { jobId: true },
    }),
    prisma.application.findMany({ where: { candidateId }, select: { jobId: true } }),
    positiveJobs(candidateId),
  ]);
  const exclude = new Set<string>([
    ...decided.map((d) => d.jobId),
    ...applied.map((a) => a.jobId),
  ]);

  const jobs = await prisma.jobPost.findMany({
    where: { status: "PUBLISHED", ...(exclude.size ? { id: { notIn: [...exclude] } } : {}) },
    include: { company: { select: { id: true, name: true, companySize: true } } },
    take: 200,
    orderBy: { createdAt: "desc" },
  });

  const scored = profileForScoring(profile);
  return jobs
    .map((job) => {
      const core = coreScore(scored, job);
      const affinity = affinityBonus(job, positives);
      return { job, coreScore: core, affinityBonus: affinity, feedScore: core + affinity };
    })
    .sort((a, b) => b.feedScore - a.feedScore || b.job.createdAt.getTime() - a.job.createdAt.getTime())
    .slice(0, take);
}

export async function candidateRoutes(app: FastifyInstance) {
  // -- Profile -------------------------------------------------------------
  app.get("/candidate/profile", { preHandler: [candidateOnly] }, async (req) => {
    const user = getUser(req);
    const profile = await requireCandidateProfile(user.id);
    const dbUser = await prisma.user.findUnique({ where: { id: user.id }, select: { name: true, email: true } });
    return { profile: { ...profile, name: dbUser?.name, email: dbUser?.email }, completeness: completenessOf(profile) };
  });

  app.put("/candidate/profile", { preHandler: [candidateOnly] }, async (req) => {
    const user = getUser(req);
    const body = profileUpdateSchema.parse(req.body);
    if (body.compMin != null && body.compMax != null && body.compMax < body.compMin) {
      throw badRequest("compMax must be >= compMin");
    }
    const existing = await requireCandidateProfile(user.id);
    const profile = await prisma.candidateProfile.update({
      where: { userId: user.id },
      data: body as never,
    });
    invalidateCandidate(existing.id);
    return { profile, completeness: completenessOf(profile) };
  });

  app.get("/candidate/profile/completeness", { preHandler: [candidateOnly] }, async (req) => {
    const profile = await requireCandidateProfile(getUser(req).id);
    return completenessOf(profile);
  });

  // -- Matched feed (deterministic score -> Gemini rerank -> 80/20 exploration) --
  app.get("/candidate/feed", { preHandler: [candidateOnly] }, async (req) => {
    const user = getUser(req);
    const profile = await requireCandidateProfile(user.id);
    const query = req.query as { page?: string; limit?: string };
    const { page, limit } = pagination(query);
    return buildCandidateFeed(profile, page, limit);
  });

  // -- Candidate job detail: public job + fit explanation + prefill + proofs --
  app.get("/candidate/jobs/:slugOrId", { preHandler: [candidateOnly] }, async (req) => {
    const profile = await requireCandidateProfile(getUser(req).id);
    const { slugOrId } = req.params as { slugOrId: string };
    const job = await prisma.jobPost.findFirst({
      where: { status: "PUBLISHED", OR: [{ slug: slugOrId }, { id: slugOrId }] },
      include: {
        company: {
          select: { id: true, name: true, website: true, industry: true, description: true, companySize: true },
        },
      },
    });
    if (!job) throw notFound("Job not found");

    const scored = profileForScoring(profile);
    const reqs = (job.applicationRequirements ?? null) as ApplicationRequirements | null;
    const proofReqs = (job.proofRequirements ?? null) as ProofRequirement[] | null;
    const [proofs, application] = await Promise.all([
      prisma.proofOfWork.findMany({ where: { candidateId: profile.id }, orderBy: { createdAt: "desc" } }),
      prisma.application.findUnique({
        where: { jobId_candidateId: { jobId: job.id, candidateId: profile.id } },
        select: { id: true, code: true, status: true },
      }),
    ]);

    return {
      job: withSalaryLpm(job),
      fit: explainFit(scored, job),
      prefill: {
        prefilled: computePrefilled(scored, reqs),
        missing: computeMissing(scored, reqs),
        missingProofRequirements: unsatisfiedProofRequirements(proofReqs, proofs),
      },
      candidateProofs: proofs,
      alreadyApplied: application,
    };
  });

  // -- Interest signals (Yes/No) --------------------------------------------
  app.post("/candidate/interests", { preHandler: [candidateOnly] }, async (req) => {
    const user = getUser(req);
    const profile = await requireCandidateProfile(user.id);
    const body = interestSchema.parse(req.body);
    const job = await prisma.jobPost.findUnique({ where: { id: body.jobId } });
    if (!job || job.status !== "PUBLISHED") throw notFound("Published job not found");

    const interest = await prisma.candidateInterest.upsert({
      where: {
        candidateId_jobId_source: { candidateId: profile.id, jobId: body.jobId, source: "FEED" },
      },
      create: { candidateId: profile.id, jobId: body.jobId, decision: body.decision, source: "FEED" },
      update: { decision: body.decision },
    });
    // A Yes/No changes which jobs are eligible, so the cached ranking is stale.
    invalidateCandidate(profile.id);
    return { interest };
  });

  app.get("/candidate/interests", { preHandler: [candidateOnly] }, async (req) => {
    const profile = await requireCandidateProfile(getUser(req).id);
    const interests = await prisma.candidateInterest.findMany({
      where: { candidateId: profile.id },
      include: { job: { select: { id: true, slug: true, title: true } } },
      orderBy: { updatedAt: "desc" },
    });
    return { interests };
  });

  // -- Onboarding choice calibration -----------------------------------------
  app.get("/candidate/onboarding/matches", { preHandler: [candidateOnly] }, async (req) => {
    const profile = await requireCandidateProfile(getUser(req).id);
    const jobs = await onboardingMatches(profile.id, profile, 3);
    return { jobs, canCalibrate: jobs.length >= 2 };
  });

  app.post("/candidate/onboarding/choice", { preHandler: [candidateOnly] }, async (req) => {
    const user = getUser(req);
    const profile = await requireCandidateProfile(user.id);
    const body = onboardingChoiceSchema.parse(req.body);
    if (body.jobAId === body.jobBId) throw badRequest("jobAId and jobBId must differ");

    const jobs = await prisma.jobPost.findMany({
      where: { id: { in: [body.jobAId, body.jobBId] }, status: "PUBLISHED" },
      select: { id: true },
    });
    if (jobs.length !== 2) throw notFound("Both jobs must be published listings");

    const decisionFor = (which: "A" | "B") => {
      if (body.selected === "NEITHER") return "NO" as const;
      if (body.selected === "BOTH") return "YES" as const;
      return body.selected === which ? ("YES" as const) : ("NO" as const);
    };
    const overFor = (which: "A" | "B") =>
      body.selected === "A" || body.selected === "B"
        ? which === "A"
          ? body.jobBId
          : body.jobAId
        : null;

    const upsert = async (jobId: string, which: "A" | "B") =>
      prisma.candidateInterest.upsert({
        where: {
          candidateId_jobId_source: { candidateId: profile.id, jobId, source: "ONBOARDING_CHOICE" },
        },
        create: {
          candidateId: profile.id,
          jobId,
          decision: decisionFor(which),
          source: "ONBOARDING_CHOICE",
          selectedOverJobId: overFor(which),
        },
        update: { decision: decisionFor(which), selectedOverJobId: overFor(which) },
      });

    const [a, b] = await Promise.all([upsert(body.jobAId, "A"), upsert(body.jobBId, "B")]);
    const next = await onboardingMatches(profile.id, profile, 3);
    return { saved: [a, b], nextMatches: next, canCalibrate: next.length >= 2 };
  });

  // -- Proofs of work ----------------------------------------------------------
  // Only { url, description } are accepted; type + skills are derived server-side.
  app.post("/candidate/proofs", { preHandler: [candidateOnly] }, async (req, reply) => {
    const profile = await requireCandidateProfile(getUser(req).id);
    const body = proofCreateSchema.parse(req.body);
    const proof = await prisma.proofOfWork.create({
      data: {
        candidateId: profile.id,
        url: body.url,
        description: body.description,
        type: deriveProofType(body.url),
        skills: deriveProofSkills(body.url, body.description),
      },
    });
    return reply.status(201).send({ proof });
  });

  app.get("/candidate/proofs", { preHandler: [candidateOnly] }, async (req) => {
    const profile = await requireCandidateProfile(getUser(req).id);
    const proofs = await prisma.proofOfWork.findMany({
      where: { candidateId: profile.id },
      orderBy: { createdAt: "desc" },
    });
    return { proofs };
  });

  app.put("/candidate/proofs/:id", { preHandler: [candidateOnly] }, async (req) => {
    const profile = await requireCandidateProfile(getUser(req).id);
    const { id } = req.params as { id: string };
    const body = proofUpdateSchema.parse(req.body);
    const existing = await prisma.proofOfWork.findFirst({ where: { id, candidateId: profile.id } });
    if (!existing) throw notFound("Proof not found");
    const url = body.url ?? existing.url;
    const description = body.description ?? existing.description;
    const proof = await prisma.proofOfWork.update({
      where: { id },
      data: { url, description, type: deriveProofType(url), skills: deriveProofSkills(url, description) },
    });
    return { proof };
  });

  app.delete("/candidate/proofs/:id", { preHandler: [candidateOnly] }, async (req, reply) => {
    const profile = await requireCandidateProfile(getUser(req).id);
    const { id } = req.params as { id: string };
    const existing = await prisma.proofOfWork.findFirst({ where: { id, candidateId: profile.id } });
    if (!existing) throw notFound("Proof not found");
    await prisma.proofOfWork.delete({ where: { id } });
    return reply.send({ ok: true });
  });
}
