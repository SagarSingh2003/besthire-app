import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { ApplicationStatus } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { requireRole, getUser } from "../lib/auth";
import { badRequest, notFound, forbidden } from "../lib/errors";
import {
  requireCandidateProfile,
  requireCompany,
  notify,
  pagination,
  profileForScoring,
} from "../lib/helpers";
import { presignGet, storageConfigured } from "../lib/storage";
import {
  computeMissing,
  computePrefilled,
  explainFit,
  unsatisfiedProofRequirements,
} from "../lib/scoring";
import {
  appRequirements,
  loadPublishedJob,
  proofRequirementsOf,
  submitApplication,
} from "../lib/apply";

const candidateOnly = requireRole("CANDIDATE");
const companyOnly = requireRole("COMPANY");

const applySchema = z.object({
  jobId: z.string().min(1),
  proofIds: z.array(z.string()).max(20).default([]),
  // Answers to any fields/questions the job prompts for (missing-last-step). Values are kept as supplied.
  answers: z.record(z.unknown()).default({}),
});

const statusSchema = z.object({
  status: z.enum(["SHORTLISTED", "INTERVIEW", "OFFERED", "REJECTED", "APPLIED"]),
  note: z.string().max(2000).optional(),
});

const ALLOWED_TRANSITIONS: Record<ApplicationStatus, ApplicationStatus[]> = {
  APPLIED: ["SHORTLISTED", "REJECTED"],
  SHORTLISTED: ["INTERVIEW", "REJECTED", "APPLIED"],
  INTERVIEW: ["OFFERED", "REJECTED", "SHORTLISTED"],
  OFFERED: ["REJECTED", "INTERVIEW"],
  HIRED: [],
  REJECTED: [],
  WITHDRAWN: [],
};

function recordHistory(
  applicationId: string,
  fromStatus: ApplicationStatus | null,
  toStatus: ApplicationStatus,
  actorUserId: string,
  actorRole: ApplicationStatusHistoryActorRole,
  note?: string,
) {
  return prisma.applicationStatusHistory.create({
    data: { applicationId, fromStatus, toStatus, actorUserId, actorRole, note },
  });
}
type ApplicationStatusHistoryActorRole = "CANDIDATE" | "COMPANY" | "ADMIN";

export async function applicationRoutes(app: FastifyInstance) {
  // -- One-click apply prefill -------------------------------------------------
  app.get("/applications/prefill/:jobId", { preHandler: [candidateOnly] }, async (req) => {
    const profile = await requireCandidateProfile(getUser(req).id);
    const job = await loadPublishedJob((req.params as { jobId: string }).jobId);
    const scoredProfile = profileForScoring(profile);
    const proofs = await prisma.proofOfWork.findMany({
      where: { candidateId: profile.id },
      orderBy: { createdAt: "desc" },
    });
    const reqs = appRequirements(job);
    return {
      job: {
        id: job.id,
        title: job.title,
        slug: job.slug,
        skills: job.skills,
        proofRequirements: proofRequirementsOf(job),
        applicationRequirements: reqs,
      },
      prefilled: computePrefilled(scoredProfile, reqs),
      missing: computeMissing(scoredProfile, reqs),
      fit: explainFit(scoredProfile, job),
      candidateProofs: proofs,
      // Proof requirements still unsatisfied even if the candidate attached everything they have:
      missingProofRequirements: unsatisfiedProofRequirements(proofRequirementsOf(job), proofs),
    };
  });

  // -- Apply --------------------------------------------------------------------
  app.post("/applications", { preHandler: [candidateOnly] }, async (req, reply) => {
    const user = getUser(req);
    const body = applySchema.parse(req.body);
    const application = await submitApplication({
      userId: user.id,
      userEmail: user.email,
      jobId: body.jobId,
      proofIds: body.proofIds,
      answers: body.answers,
    });
    return reply.status(201).send({ application });
  });

  // -- Candidate side -------------------------------------------------------------
  app.get("/candidate/applications", { preHandler: [candidateOnly] }, async (req) => {
    const profile = await requireCandidateProfile(getUser(req).id);
    const applications = await prisma.application.findMany({
      where: { candidateId: profile.id },
      include: {
        job: { include: { company: { select: { id: true, name: true } } } },
        hire: { select: { id: true, status: true, feeAmount: true, annualSalary: true } },
      },
      orderBy: { createdAt: "desc" },
    });
    return { applications };
  });

  app.get("/candidate/applications/:id", { preHandler: [candidateOnly] }, async (req) => {
    const profile = await requireCandidateProfile(getUser(req).id);
    const { id } = req.params as { id: string };
    const application = await prisma.application.findFirst({
      where: { id, candidateId: profile.id },
      include: {
        job: { include: { company: { select: { id: true, name: true } } } },
        history: { orderBy: { createdAt: "asc" } },
        hire: true,
      },
    });
    if (!application) throw notFound("Application not found");
    return { application };
  });

  app.post("/candidate/applications/:id/withdraw", { preHandler: [candidateOnly] }, async (req) => {
    const user = getUser(req);
    const profile = await requireCandidateProfile(user.id);
    const { id } = req.params as { id: string };
    const application = await prisma.application.findFirst({
      where: { id, candidateId: profile.id },
      include: { job: { include: { company: true } } },
    });
    if (!application) throw notFound("Application not found");
    if (application.status === "HIRED" || application.status === "WITHDRAWN") {
      throw badRequest(`Cannot withdraw an application in status ${application.status}`);
    }
    const updated = await prisma.$transaction(async (tx) => {
      const u = await tx.application.update({ where: { id }, data: { status: "WITHDRAWN" } });
      await tx.applicationStatusHistory.create({
        data: {
          applicationId: id,
          fromStatus: application.status,
          toStatus: "WITHDRAWN",
          actorUserId: user.id,
          actorRole: "CANDIDATE",
        },
      });
      return u;
    });
    if (application.job.company.ownerId) {
      await notify(
        application.job.company.ownerId,
        "APPLICATION_WITHDRAWN",
        "A candidate withdrew their application",
        `Application ${application.code} for ${application.job.title} was withdrawn.`,
        { applicationId: id, applicationCode: application.code },
      );
    }
    return { application: updated };
  });

  // -- Company side -----------------------------------------------------------------
  const companyApplicationList = async (
    req: import("fastify").FastifyRequest,
    jobIdFilter?: string,
  ) => {
    const user = getUser(req);
    const company = await requireCompany(user.id);
    const query = req.query as {
      status?: string;
      jobId?: string;
      hasProof?: string;
      minPriority?: string;
      page?: string;
      limit?: string;
    };
    const { page, limit, skip } = pagination(query);

    const where: Record<string, unknown> = { job: { companyId: company.id } };
    const jobId = jobIdFilter ?? query.jobId;
    if (jobId) {
      const owned = await prisma.jobPost.findFirst({ where: { id: jobId, companyId: company.id } });
      if (!owned) throw forbidden("Job not found for your company");
      where.jobId = jobId;
    }
    if (
      query.status &&
      ["APPLIED", "SHORTLISTED", "INTERVIEW", "OFFERED", "HIRED", "REJECTED", "WITHDRAWN"].includes(query.status)
    ) {
      where.status = query.status;
    }
    if (query.hasProof === "true") where.proofIds = { isEmpty: false };
    if (query.hasProof === "false") where.proofIds = { isEmpty: true };
    if (query.minPriority) where.priorityScore = { gte: Number(query.minPriority) || 0 };

    const [applications, total] = await Promise.all([
      prisma.application.findMany({
        where: where as never,
        include: {
          job: { select: { id: true, title: true, slug: true, status: true } },
          hire: { select: { id: true, status: true, feeAmount: true, annualSalary: true } },
        },
        orderBy: [{ priorityScore: "desc" }, { createdAt: "desc" }],
        skip,
        take: limit,
      }),
      prisma.application.count({ where: where as never }),
    ]);
    return { applications, page, limit, total };
  };

  app.get("/company/applications", { preHandler: [companyOnly] }, async (req) => companyApplicationList(req));
  app.get("/company/jobs/:id/applications", { preHandler: [companyOnly] }, async (req) =>
    companyApplicationList(req, (req.params as { id: string }).id),
  );

  app.get("/company/applications/:id", { preHandler: [companyOnly] }, async (req) => {
    const company = await requireCompany(getUser(req).id);
    const { id } = req.params as { id: string };
    const application = await prisma.application.findFirst({
      where: { id, job: { companyId: company.id } },
      include: {
        job: true,
        history: { orderBy: { createdAt: "asc" } },
        hire: true,
        candidate: { include: { user: { select: { id: true, name: true, email: true } } } },
      },
    });
    if (!application) throw notFound("Application not found for your company");
    // Resume files are private: mint a short-lived URL instead of exposing the object key.
    const resumeDownloadUrl =
      application.candidate.resumeObjectKey && storageConfigured()
        ? await presignGet(application.candidate.resumeObjectKey, 900)
        : null;
    return { application, resumeDownloadUrl };
  });

  app.patch("/company/applications/:id/status", { preHandler: [companyOnly] }, async (req) => {
    const user = getUser(req);
    const company = await requireCompany(user.id);
    const { id } = req.params as { id: string };
    const body = statusSchema.parse(req.body);

    const application = await prisma.application.findFirst({
      where: { id, job: { companyId: company.id } },
      include: { candidate: true, job: true },
    });
    if (!application) throw notFound("Application not found for your company");

    const allowed = ALLOWED_TRANSITIONS[application.status];
    if (!allowed.includes(body.status)) {
      throw badRequest(
        `Cannot move application from ${application.status} to ${body.status}. Allowed: ${allowed.join(", ") || "none (terminal)"}`,
      );
    }

    const updated = await prisma.$transaction(async (tx) => {
      const u = await tx.application.update({ where: { id }, data: { status: body.status } });
      await tx.applicationStatusHistory.create({
        data: {
          applicationId: id,
          fromStatus: application.status,
          toStatus: body.status,
          actorUserId: user.id,
          actorRole: "COMPANY",
          note: body.note,
        },
      });
      return u;
    });

    await notify(
      application.candidate.userId,
      "APPLICATION_STATUS",
      `Application update: ${body.status}`,
      `Your application (${application.code}) for ${application.job.title} is now ${body.status}.`,
      { applicationId: id, applicationCode: application.code, status: body.status },
    );

    return { application: updated };
  });
}
