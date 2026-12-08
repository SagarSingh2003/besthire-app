import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { getCompany, listCompanies } from "../../lib/api/companies.js";
import type { CompanyReadStore, SuppressionChecker } from "../../lib/api/companies.js";
import { notFound } from "../../lib/errors.js";

const statusValues = [
  "new",
  "domain_resolved",
  "enriched",
  "needs_contact",
  "skipped",
  "failed",
] as const;

const listQuerySchema = z.object({
  status: z.enum(statusValues).optional(),
  since: z.iso.datetime().optional(),
  needs_contact: z.enum(["true", "false"]).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

const paramsSchema = z.object({ id: z.uuid() });

export interface CompanyRoutesOptions {
  store: CompanyReadStore;
  suppression: SuppressionChecker;
  apiKeyGuard: (req: FastifyRequest) => Promise<void>;
}

/** Read-only company API: list with filters, and detail by id. */
export async function companyRoutes(
  app: FastifyInstance,
  options: CompanyRoutesOptions,
): Promise<void> {
  app.get("/v1/companies", { preHandler: [options.apiKeyGuard] }, async (req) => {
    const query = listQuerySchema.parse(req.query);
    const companies = await listCompanies(options.store, options.suppression, {
      ...(query.status ? { status: query.status } : {}),
      ...(query.since ? { since: new Date(query.since) } : {}),
      ...(query.needs_contact !== undefined
        ? { needsContact: query.needs_contact === "true" }
        : {}),
      limit: query.limit,
    });
    return { companies };
  });

  app.get("/v1/companies/:id", { preHandler: [options.apiKeyGuard] }, async (req) => {
    const { id } = paramsSchema.parse(req.params);
    const company = await getCompany(options.store, options.suppression, id);
    if (!company) throw notFound("Company not found");
    return { company };
  });
}
