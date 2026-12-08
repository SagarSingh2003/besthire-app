import type { FastifyInstance } from "fastify";
import { prisma } from "../lib/prisma";
import { notFound } from "../lib/errors";
import { pagination } from "../lib/helpers";
import { withSalaryLpm } from "../lib/salary";
import type { JobStatus } from "@prisma/client";

/** Public job board: no auth. This is the publicly-available JD surface. */
export async function publicJobRoutes(app: FastifyInstance) {
  app.get("/jobs", async (req) => {
    const query = req.query as {
      search?: string;
      skill?: string;
      workMode?: string;
      location?: string;
      companyId?: string;
      page?: string;
      limit?: string;
    };
    const { page, limit, skip } = pagination(query);

    const conditions: Record<string, unknown>[] = [{ status: "PUBLISHED" as JobStatus }];
    if (query.companyId) conditions.push({ companyId: query.companyId });
    if (query.skill) conditions.push({ skills: { has: query.skill } });
    if (query.workMode) conditions.push({ workMode: query.workMode.toUpperCase() });
    if (query.location)
      conditions.push({ location: { contains: query.location, mode: "insensitive" } });
    if (query.search) {
      conditions.push({
        OR: [
          { title: { contains: query.search, mode: "insensitive" } },
          { description: { contains: query.search, mode: "insensitive" } },
          { skills: { has: query.search } },
        ],
      });
    }

    const where = { AND: conditions };
    const [jobs, total] = await Promise.all([
      prisma.jobPost.findMany({
        where: where as never,
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
        include: { company: { select: { id: true, name: true, website: true, companySize: true } } },
      }),
      prisma.jobPost.count({ where: where as never }),
    ]);

    return { jobs: jobs.map(withSalaryLpm), page, limit, total };
  });

  // Addressable by public slug (preferred for shared links) or by id.
  app.get("/jobs/:slugOrId", async (req) => {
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
    return { job: withSalaryLpm(job) };
  });
}
