import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { SuppressionStore } from "../../lib/api/suppressions.js";
import { badRequest, notFound } from "../../lib/errors.js";
import { normalizeDomain } from "../../lib/email/patterns.js";

const addBodySchema = z.object({
  value: z.string().trim().min(3).max(253),
  kind: z.enum(["email", "domain"]).optional(),
  reason: z.string().trim().min(1).max(200).default("manual"),
});

const listQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

const valueParamsSchema = z.object({ value: z.string().min(3).max(253) });

/** Normalizes and validates a suppression value; infers email vs domain. */
export function normalizeSuppressionInput(
  value: string,
  kind?: "email" | "domain",
): { value: string; kind: "email" | "domain" } {
  const trimmed = value.trim().toLowerCase();
  if (kind === "email" || (!kind && trimmed.includes("@"))) {
    if (!z.email().safeParse(trimmed).success) {
      throw badRequest("Invalid email address", { value });
    }
    return { value: trimmed, kind: "email" };
  }
  const domain = normalizeDomain(trimmed);
  if (!domain) throw badRequest("Invalid domain", { value });
  return { value: domain, kind: "domain" };
}

export interface SuppressionRoutesOptions {
  store: SuppressionStore;
  apiKeyGuard: (req: FastifyRequest) => Promise<void>;
}

/** Opt-outs: list, add and remove suppression entries. */
export async function suppressionRoutes(
  app: FastifyInstance,
  options: SuppressionRoutesOptions,
): Promise<void> {
  app.get("/v1/suppressions", { preHandler: [options.apiKeyGuard] }, async (req) => {
    const { limit } = listQuerySchema.parse(req.query);
    return { suppressions: await options.store.list(limit) };
  });

  app.post("/v1/suppressions", { preHandler: [options.apiKeyGuard] }, async (req, reply) => {
    const body = addBodySchema.parse(req.body);
    const normalized = normalizeSuppressionInput(body.value, body.kind);
    const suppression = await options.store.add({ ...normalized, reason: body.reason });
    return reply.status(201).send({ suppression });
  });

  app.delete("/v1/suppressions/:value", { preHandler: [options.apiKeyGuard] }, async (req) => {
    const { value } = valueParamsSchema.parse(req.params);
    const normalized = decodeURIComponent(value).toLowerCase();
    const removed = await options.store.remove(normalized);
    if (!removed) throw notFound("Suppression entry not found");
    return { ok: true, value: normalized };
  });
}
