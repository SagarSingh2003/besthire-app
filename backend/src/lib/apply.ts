import { prisma } from "./prisma";
import { badRequest, notFound } from "./errors";
import {
  generateApplicationCode,
  notify,
  profileForScoring,
  requireCandidateProfile,
} from "./helpers";
import {
  computeMissing,
  computePrefilled,
  coreScore,
  explainFit,
  hasRelevantProof,
  priorityScore,
  proofBonus,
  unsatisfiedProofRequirements,
  type ApplicationRequirements,
  type ProofRequirement,
} from "./scoring";

export const appRequirements = (job: { applicationRequirements: unknown }) =>
  (job.applicationRequirements ?? null) as ApplicationRequirements | null;

export const proofRequirementsOf = (job: { proofRequirements: unknown }) =>
  (job.proofRequirements ?? null) as ProofRequirement[] | null;

export async function loadPublishedJob(jobIdOrSlug: string) {
  const job = await prisma.jobPost.findFirst({
    where: { status: "PUBLISHED", OR: [{ id: jobIdOrSlug }, { slug: jobIdOrSlug }] },
    include: { company: { select: { id: true, name: true, ownerId: true } } },
  });
  if (!job) throw notFound("Published job not found");
  return job;
}

/**
 * Creates an application after checking the profile prefill, required
 * questions and proof requirements. Shared by the REST endpoint and the chat
 * agent so both enforce exactly the same rules.
 */
export async function submitApplication(input: {
  userId: string;
  userEmail: string;
  jobId: string;
  proofIds: string[];
  answers: Record<string, unknown>;
}) {
  const profile = await requireCandidateProfile(input.userId);
  const dbUser = await prisma.user.findUnique({
    where: { id: input.userId },
    select: { name: true, email: true },
  });
  const job = await loadPublishedJob(input.jobId);

  // Every application must be attributable to a company on BestHire. Scraped
  // jobs have no owner, so an application there can never reach anyone (and
  // could never produce a hire). Send candidates to the official apply link.
  if (!job.company.ownerId) {
    throw badRequest(
      "This job was imported from an external source, so applications here can't reach the company. Apply on the company's site instead.",
      { directApplyUrl: job.directApplyUrl ?? null },
    );
  }

  const existing = await prisma.application.findUnique({
    where: { jobId_candidateId: { jobId: job.id, candidateId: profile.id } },
  });
  if (existing) {
    throw badRequest("You have already applied to this job", { applicationCode: existing.code });
  }

  const uniqueProofIds = [...new Set(input.proofIds)];
  const selectedProofs =
    uniqueProofIds.length > 0
      ? await prisma.proofOfWork.findMany({
          where: { id: { in: uniqueProofIds }, candidateId: profile.id },
        })
      : [];
  if (selectedProofs.length !== uniqueProofIds.length) {
    throw badRequest("One or more proofIds do not belong to your profile");
  }

  const reqs = appRequirements(job);
  const scoredProfile = profileForScoring(profile);
  const missing = computeMissing(scoredProfile, reqs, input.answers);
  const unsatisfied = unsatisfiedProofRequirements(proofRequirementsOf(job), selectedProofs);
  if (missing.length > 0 || unsatisfied.length > 0) {
    throw badRequest("Application is missing required information", {
      missing,
      unsatisfiedProofRequirements: unsatisfied,
      fit: explainFit(scoredProfile, job),
    });
  }

  // A job's compulsory assignment needs its own submission link.
  const assignmentUrl =
    typeof input.answers.assignmentUrl === "string" ? input.answers.assignmentUrl.trim() : "";
  if (job.assignment) {
    if (!assignmentUrl) {
      throw badRequest("Application is missing required information", {
        missing: [{ field: "assignmentUrl", label: "Assignment submission link", type: "CUSTOM_QUESTION" }],
        assignment: job.assignment,
      });
    }
    try {
      const parsed = new URL(assignmentUrl);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new Error("bad protocol");
    } catch {
      throw badRequest("Assignment link must be a valid http(s) URL", { field: "assignmentUrl" });
    }
  }

  const mergedAnswers: Record<string, unknown> = {
    ...computePrefilled(scoredProfile, reqs),
    ...input.answers,
  };
  const salaryRaw = input.answers.salaryExpectation ?? input.answers.compMin;
  const salaryExpectation =
    salaryRaw != null && Number.isFinite(Number(salaryRaw))
      ? Number(salaryRaw)
      : (profile.compMin ?? null);

  const core = coreScore(scoredProfile, job);
  const bonus = proofBonus(job, selectedProofs, proofRequirementsOf(job));
  const relevant = hasRelevantProof(job, selectedProofs, proofRequirementsOf(job));

  const snapshot = {
    candidate: {
      id: profile.id,
      userId: profile.userId,
      name: dbUser?.name ?? null,
      email: dbUser?.email ?? input.userEmail,
      headline: profile.headline,
      summary: profile.summary,
      skills: profile.skills,
      location: profile.location,
      preferredWorkModes: profile.preferredWorkModes,
      compMin: profile.compMin,
      compMax: profile.compMax,
      graduationStatus: profile.graduationStatus,
      graduationYear: profile.graduationYear,
      yearsOfExperience: profile.yearsOfExperience,
      noticePeriod: profile.noticePeriod,
      githubUrl: profile.githubUrl,
      linkedinUrl: profile.linkedinUrl,
      portfolioUrl: profile.portfolioUrl,
      resumeUrl: profile.resumeUrl,
      resumeObjectKey: profile.resumeObjectKey,
      resumeFileName: profile.resumeFileName,
      phone: profile.phone,
      extraContext: profile.extraContext,
      experiences: profile.experiences,
      educations: profile.educations,
    },
    job: {
      id: job.id,
      title: job.title,
      slug: job.slug,
      companyId: job.companyId,
      companyName: job.company.name,
    },
    proofs: selectedProofs,
    answers: mergedAnswers,
    salaryExpectation,
    appliedAt: new Date().toISOString(),
  };

  let created;
  for (let attempt = 0; attempt < 5 && !created; attempt++) {
    try {
      created = await prisma.$transaction(async (tx) => {
        const application = await tx.application.create({
          data: {
            code: generateApplicationCode(),
            jobId: job.id,
            candidateId: profile.id,
            proofIds: uniqueProofIds,
            assignmentUrl: assignmentUrl || null,
            profileSnapshot: snapshot as never,
            answers: mergedAnswers as never,
            salaryExpectation,
            coreScore: core,
            priorityScore: priorityScore(core, bonus),
            hasRelevantProof: relevant,
          },
          include: {
            job: true,
            history: true,
          },
        });
        await tx.applicationStatusHistory.create({
          data: {
            applicationId: application.id,
            fromStatus: null,
            toStatus: "APPLIED",
            actorUserId: input.userId,
            actorRole: "CANDIDATE",
          },
        });
        return application;
      });
    } catch (err) {
      // BH-code collision: retry with a fresh code. Anything else is a real error.
      if ((err as { code?: string })?.code === "P2002" && attempt < 4) continue;
      throw err;
    }
  }
  if (!created) throw badRequest("Could not create application — please retry");

  if (job.company.ownerId) {
    await notify(
      job.company.ownerId,
      "NEW_APPLICATION",
      `New application for ${job.title}`,
      `${dbUser?.name ?? "A candidate"} applied with proof${selectedProofs.length > 0 ? " attached" : ""}.`,
      { applicationId: created.id, applicationCode: created.code, jobId: job.id },
    );
  }

  return created;
}
