import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { HireStatus } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { requireRole, getUser } from "../lib/auth";
import { badRequest, notFound, conflict } from "../lib/errors";
import { requireCandidateProfile, requireCompany, notify } from "../lib/helpers";
import { env } from "../config";
import { salaryCheck, placementFee } from "../lib/fees";

const companyOnly = requireRole("COMPANY");
const candidateOnly = requireRole("CANDIDATE");

const hireMarkSchema = z.object({
  annualSalary: z.number().int().positive(),
  joiningDate: z.string().datetime().optional(),
  title: z.string().max(300).optional(),
  offerLetterUrl: z.string().url().optional(),
  // The company must explicitly accept the placement fee at hire time.
  acceptFee: z.literal(true),
});

const confirmJoiningSchema = z.object({
  joiningDate: z.string().datetime().optional(),
});

const hireInclude = {
  application: { select: { id: true, code: true, status: true } },
  job: { select: { id: true, title: true, slug: true } },
  company: { select: { id: true, name: true, ownerId: true } },
  candidate: { include: { user: { select: { id: true, name: true, email: true } } } },
} as const;

export async function hireRoutes(app: FastifyInstance) {
  // Company marks a candidate hired through BestHire. This is the billable event:
  // feeAmount is computed server-side from the salary snapshot, never client-supplied.
  app.post("/company/applications/:id/hire", { preHandler: [companyOnly] }, async (req, reply) => {
    const user = getUser(req);
    const company = await requireCompany(user.id);
    const { id } = req.params as { id: string };
    const body = hireMarkSchema.parse(req.body);

    const application = await prisma.application.findFirst({
      where: { id, job: { companyId: company.id } },
      include: { candidate: true, job: true, hire: true },
    });
    if (!application) throw notFound("Application not found for your company");
    // A rejected hire (candidate declined / admin rejected) can be reopened;
    // any other existing hire is final.
    if (application.hire && application.hire.status !== "REJECTED") {
      throw conflict("A hire record already exists for this application");
    }
    if (application.status === "REJECTED" || application.status === "WITHDRAWN") {
      throw badRequest(`Cannot hire an application in status ${application.status}`);
    }
    // The offer is the anchor of the success-fee model: hire only after OFFERED,
    // so the fee always corresponds to a real offer the candidate accepted.
    if (application.status !== "OFFERED") {
      throw badRequest(
        `Move the application to OFFERED before marking a hire (current status: ${application.status})`,
      );
    }

    const feePercent = env.FEE_PERCENT;
    const feeAmount = placementFee(body.annualSalary, feePercent);
    const check = salaryCheck(body.annualSalary, application.job, application.salaryExpectation);

    const hire = await prisma.$transaction(async (tx) => {
      const data = {
        annualSalary: body.annualSalary,
        feePercent,
        feeAmount,
        feeAgreedAt: new Date(),
        salaryCheck: check,
        title: body.title,
        joiningDate: body.joiningDate ? new Date(body.joiningDate) : null,
        offerLetterUrl: body.offerLetterUrl,
        status: "PENDING_CANDIDATE_CONFIRMATION" as const,
        hiredAt: new Date(),
        candidateConfirmedAt: null,
        verifiedAt: null,
        verifiedById: null,
        verificationNote: null,
        invoiceRef: null,
        paymentRef: null,
        paidAt: null,
      };
      const created = application.hire
        ? await tx.hireRecord.update({
            where: { id: application.hire.id },
            data,
            include: hireInclude,
          })
        : await tx.hireRecord.create({
            data: {
              ...data,
              applicationId: application.id,
              jobId: application.jobId,
              companyId: company.id,
              candidateId: application.candidateId,
            },
            include: hireInclude,
          });
      await tx.application.update({ where: { id }, data: { status: "HIRED" } });
      await tx.applicationStatusHistory.create({
        data: {
          applicationId: id,
          fromStatus: application.status,
          toStatus: "HIRED",
          actorUserId: user.id,
          actorRole: "COMPANY",
          note: `${application.hire ? "Re-marked" : "Marked"} hired at annual salary ${body.annualSalary}`,
        },
      });
      return created;
    });

    await notify(
      application.candidate.userId,
      "HIRE_MARKED",
      "You've been marked as hired!",
      `${company.name} marked you as hired for ${application.job.title} via BestHire (${application.code}). Please confirm your joining to complete attribution.`,
      { hireId: hire.id, applicationCode: application.code },
    );

    return reply.status(201).send({ hire });
  });

  app.get("/company/hires", { preHandler: [companyOnly] }, async (req) => {
    const company = await requireCompany(getUser(req).id);
    const query = req.query as { status?: string };
    const valid: HireStatus[] = [
      "PENDING_CANDIDATE_CONFIRMATION",
      "CONFIRMED_BY_CANDIDATE",
      "VERIFIED",
      "INVOICED",
      "PAID",
      "REJECTED",
    ];
    const hires = await prisma.hireRecord.findMany({
      where: {
        companyId: company.id,
        ...(query.status && valid.includes(query.status as HireStatus)
          ? { status: query.status as HireStatus }
          : {}),
      },
      include: hireInclude,
      orderBy: { createdAt: "desc" },
    });
    const totalFees = hires
      .filter((h) => h.status !== "REJECTED")
      .reduce((sum, h) => sum + h.feeAmount, 0);
    return { hires, totalFees };
  });

  app.get("/candidate/hires", { preHandler: [candidateOnly] }, async (req) => {
    const profile = await requireCandidateProfile(getUser(req).id);
    const hires = await prisma.hireRecord.findMany({
      where: { candidateId: profile.id },
      include: hireInclude,
      orderBy: { createdAt: "desc" },
    });
    return { hires };
  });

  // Candidate confirms they actually joined — second half of dual confirmation.
  app.post("/candidate/hires/:id/confirm-joining", { preHandler: [candidateOnly] }, async (req) => {
    const profile = await requireCandidateProfile(getUser(req).id);
    const { id } = req.params as { id: string };
    const body = confirmJoiningSchema.parse(req.body ?? {});

    const hire = await prisma.hireRecord.findFirst({
      where: { id, candidateId: profile.id },
      include: { company: true, job: true },
    });
    if (!hire) throw notFound("Hire record not found");
    if (hire.status !== "PENDING_CANDIDATE_CONFIRMATION") {
      throw badRequest(`Cannot confirm joining from status ${hire.status}`);
    }

    const updated = await prisma.hireRecord.update({
      where: { id },
      data: {
        status: "CONFIRMED_BY_CANDIDATE",
        candidateConfirmedAt: new Date(),
        joiningDate: body.joiningDate ? new Date(body.joiningDate) : (hire.joiningDate ?? new Date()),
      },
      include: hireInclude,
    });

    if (hire.company.ownerId) {
      await notify(
        hire.company.ownerId,
        "HIRE_CONFIRMED_BY_CANDIDATE",
        "Candidate confirmed joining",
        `Your hire for ${hire.job.title} was confirmed by the candidate and is awaiting admin verification.`,
        { hireId: id },
      );
    }

    return { hire: updated };
  });

  // Candidate says they did not join (protects admin from verifying a phantom hire).
  app.post("/candidate/hires/:id/decline", { preHandler: [candidateOnly] }, async (req) => {
    const profile = await requireCandidateProfile(getUser(req).id);
    const user = getUser(req);
    const { id } = req.params as { id: string };
    const hire = await prisma.hireRecord.findFirst({
      where: { id, candidateId: profile.id },
      include: { company: true, job: true },
    });
    if (!hire) throw notFound("Hire record not found");
    if (hire.status !== "PENDING_CANDIDATE_CONFIRMATION") {
      throw badRequest(`Cannot decline joining from status ${hire.status}`);
    }
    const updated = await prisma.$transaction(async (tx) => {
      const h = await tx.hireRecord.update({
        where: { id },
        data: { status: "REJECTED", verificationNote: "Candidate declined: did not join via this hire" },
        include: hireInclude,
      });
      // The hire did not happen: reopen the application at the offer stage instead
      // of leaving it stuck at HIRED.
      await tx.application.update({ where: { id: hire.applicationId }, data: { status: "OFFERED" } });
      await tx.applicationStatusHistory.create({
        data: {
          applicationId: hire.applicationId,
          fromStatus: "HIRED",
          toStatus: "OFFERED",
          actorUserId: user.id,
          actorRole: "CANDIDATE",
          note: "Candidate declined the hire - application reopened",
        },
      });
      return h;
    });

    if (hire.company.ownerId) {
      await notify(
        hire.company.ownerId,
        "HIRE_DECLINED_BY_CANDIDATE",
        "Candidate did not join",
        `The hire for ${hire.job.title} was declined by the candidate. The application is back at OFFERED.`,
        { hireId: id },
      );
    }

    return { hire: updated };
  });
}
