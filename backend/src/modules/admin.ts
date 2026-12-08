import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Prisma, type HireStatus, type Role } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { requireRole, getUser } from "../lib/auth";
import { badRequest, notFound } from "../lib/errors";
import { notify, pagination } from "../lib/helpers";

const adminOnly = requireRole("ADMIN");

const HIRE_INCLUDE = {
  application: { select: { id: true, code: true, status: true } },
  job: { select: { id: true, title: true, slug: true } },
  company: { select: { id: true, name: true, ownerId: true, domain: true } },
  candidate: { include: { user: { select: { id: true, name: true, email: true } } } },
} as const;

async function loadHire(id: string) {
  const hire = await prisma.hireRecord.findUnique({
    where: { id },
    include: HIRE_INCLUDE,
  });
  if (!hire) throw notFound("Hire record not found");
  return hire;
}

export async function adminRoutes(app: FastifyInstance) {
  app.get("/admin/stats", { preHandler: [adminOnly] }, async () => {
    const [userGroups, companies, publishedJobs, applications, hireAgg, paidAgg, verifiedAgg] =
      await Promise.all([
        prisma.user.groupBy({ by: ["role"], _count: { _all: true } }),
        prisma.company.count(),
        prisma.jobPost.count({ where: { status: "PUBLISHED" } }),
        prisma.application.count(),
        prisma.hireRecord.aggregate({
          where: { status: { not: "REJECTED" } },
          _sum: { feeAmount: true },
          _count: { _all: true },
        }),
        prisma.hireRecord.aggregate({
          where: { status: "PAID" },
          _sum: { feeAmount: true },
          _count: { _all: true },
        }),
        prisma.hireRecord.aggregate({
          where: { status: { in: ["VERIFIED", "INVOICED"] } },
          _sum: { feeAmount: true },
        }),
      ]);

    const usersByRole: Record<string, number> = {};
    for (const g of userGroups) usersByRole[g.role] = g._count._all;

    return {
      usersByRole,
      companies,
      publishedJobs,
      applications,
      hires: hireAgg._count._all,
      fees: {
        pipeline: hireAgg._sum.feeAmount ?? 0, // marked hired, not yet rejected
        verifiedUnpaid: verifiedAgg._sum.feeAmount ?? 0, // verified/invoiced, awaiting payment
        collected: paidAgg._sum.feeAmount ?? 0,
      },
    };
  });

  app.get("/admin/hires", { preHandler: [adminOnly] }, async (req) => {
    const query = req.query as { status?: string; page?: string; limit?: string };
    const { page, limit, skip } = pagination(query);
    const valid: HireStatus[] = [
      "PENDING_CANDIDATE_CONFIRMATION",
      "CONFIRMED_BY_CANDIDATE",
      "VERIFIED",
      "INVOICED",
      "PAID",
      "REJECTED",
    ];
    const where = query.status && valid.includes(query.status as HireStatus)
      ? { status: query.status as HireStatus }
      : {};
    const [hires, total] = await Promise.all([
      prisma.hireRecord.findMany({
        where,
        include: HIRE_INCLUDE,
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
      }),
      prisma.hireRecord.count({ where }),
    ]);
    return { hires, page, limit, total };
  });

  const transition = async (
    id: string,
    from: HireStatus[],
    data: Record<string, unknown>,
    notifyCompany?: { title: string; body: string },
    notifyCandidate?: { title: string; body: string },
  ) => {
    const hire = await loadHire(id);
    if (!from.includes(hire.status)) {
      throw badRequest(`Cannot perform this action from status ${hire.status}. Expected: ${from.join(" | ")}`);
    }
    const updated = await prisma.hireRecord.update({
      where: { id },
      data: data as never,
      include: HIRE_INCLUDE,
    });
    if (notifyCompany && hire.company.ownerId) {
      await notify(hire.company.ownerId, "HIRE_STATUS", notifyCompany.title, notifyCompany.body, { hireId: id });
    }
    if (notifyCandidate) {
      await notify(
        hire.candidate.userId,
        "HIRE_STATUS",
        notifyCandidate.title,
        notifyCandidate.body,
        { hireId: id },
      );
    }
    return updated;
  };

  app.post("/admin/hires/:id/verify", { preHandler: [adminOnly] }, async (req) => {
    const admin = getUser(req);
    const { id } = req.params as { id: string };
    const body = z.object({ note: z.string().max(2000).optional() }).parse(req.body ?? {});
    const hire = await transition(
      id,
      ["CONFIRMED_BY_CANDIDATE"],
      {
        status: "VERIFIED" satisfies HireStatus,
        verifiedAt: new Date(),
        verifiedById: admin.id,
        verificationNote: body.note,
      },
      {
        title: "Hire verified — invoice issued",
        body: "BestHire admin verified this hire. Your BestHire fee invoice is now issued (see hire record for amount).",
      },
      {
        title: "Your hire was verified",
        body: "BestHire admin verified your joining. Welcome aboard!",
      },
    );
    return { hire };
  });

  app.post("/admin/hires/:id/reject", { preHandler: [adminOnly] }, async (req) => {
    const admin = getUser(req);
    const { id } = req.params as { id: string };
    const body = z.object({ note: z.string().max(2000).optional() }).parse(req.body ?? {});
    const hire = await transition(
      id,
      ["PENDING_CANDIDATE_CONFIRMATION", "CONFIRMED_BY_CANDIDATE"],
      { status: "REJECTED" satisfies HireStatus, verificationNote: body.note },
      {
        title: "Hire verification rejected",
        body: "BestHire admin could not verify this hire. Contact support with an offer letter if this is a mistake.",
      },
    );
    // Reopen the application so the pipeline matches reality (a rejected hire
    // must not leave the application stuck at HIRED).
    if (hire.application.status === "HIRED") {
      await prisma.$transaction(async (tx) => {
        await tx.application.update({ where: { id: hire.application.id }, data: { status: "OFFERED" } });
        await tx.applicationStatusHistory.create({
          data: {
            applicationId: hire.application.id,
            fromStatus: "HIRED",
            toStatus: "OFFERED",
            actorUserId: admin.id,
            actorRole: "ADMIN",
            note: body.note ? `Hire rejected: ${body.note}` : "Hire rejected - application reopened",
          },
        });
      });
    }
    return { hire };
  });

  app.post("/admin/hires/:id/invoice", { preHandler: [adminOnly] }, async (req) => {
    const { id } = req.params as { id: string };
    const body = z.object({ invoiceRef: z.string().min(1).max(200) }).parse(req.body);
    const hire = await transition(
      id,
      ["VERIFIED"],
      { status: "INVOICED" satisfies HireStatus, invoiceRef: body.invoiceRef },
      {
        title: `Invoice ${body.invoiceRef} issued`,
        body: "Your BestHire placement fee invoice has been issued. See the hire record for the amount due.",
      },
    );
    return { hire };
  });

  app.post("/admin/hires/:id/mark-paid", { preHandler: [adminOnly] }, async (req) => {
    const { id } = req.params as { id: string };
    const body = z.object({ paymentRef: z.string().max(200).optional() }).parse(req.body ?? {});
    const hire = await transition(
      id,
      ["INVOICED"],
      {
        status: "PAID" satisfies HireStatus,
        paidAt: new Date(),
        paymentRef: body.paymentRef,
      },
      {
        title: "Payment received — thank you",
        body: "BestHire placement fee marked as paid. This hire is fully closed out.",
      },
    );
    return { hire };
  });

  app.get("/admin/applications", { preHandler: [adminOnly] }, async (req) => {
    const query = req.query as { status?: string; page?: string; limit?: string };
    const { page, limit, skip } = pagination(query);
    const where = query.status ? { status: query.status as never } : {};
    const [applications, total] = await Promise.all([
      prisma.application.findMany({
        where,
        include: {
          job: { select: { id: true, title: true, company: { select: { id: true, name: true } } } },
          candidate: { include: { user: { select: { id: true, name: true, email: true } } } },
          hire: { select: { id: true, status: true, feeAmount: true } },
        },
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
      }),
      prisma.application.count({ where }),
    ]);
    return { applications, page, limit, total };
  });

  app.get("/admin/users", { preHandler: [adminOnly] }, async (req) => {
    const query = req.query as { role?: string; page?: string; limit?: string };
    const { page, limit, skip } = pagination(query);
    const role =
      query.role === "CANDIDATE" || query.role === "COMPANY" || query.role === "ADMIN"
        ? (query.role as Role)
        : undefined;
    const where: Prisma.UserWhereInput = role ? { role } : {};
    const [users, total] = await Promise.all([
      prisma.user.findMany({
        where,
        select: { id: true, email: true, name: true, role: true, createdAt: true },
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
      }),
      prisma.user.count({ where }),
    ]);
    return { users, page, limit, total };
  });
}

// re-exported for route registration typing convenience
export { loadHire };
