import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { EmailGuessService } from "../../lib/email/email-guess-service.js";

const bodySchema = z.object({
  first: z.string().trim().min(1).max(80),
  last: z.string().trim().min(1).max(80),
  domain: z.string().trim().min(3).max(253),
  force: z.boolean().optional(),
});

const paramsSchema = z.object({ id: z.uuid() });

export interface EmailGuessRoutesOptions {
  service: EmailGuessService;
  apiKeyGuard: (req: FastifyRequest) => Promise<void>;
}

/** Public email-guess API, mounted at the root because the paths carry /v1. */
export async function emailGuessRoutes(
  app: FastifyInstance,
  options: EmailGuessRoutesOptions,
): Promise<void> {
  // Ranked candidates come back immediately; verification continues in the
  // background and is observable through GET /v1/email-guess/:id.
  app.post("/v1/email-guess", { preHandler: [options.apiKeyGuard] }, async (req) => {
    const body = bodySchema.parse(req.body);
    return options.service.submit({
      firstName: body.first,
      lastName: body.last,
      domain: body.domain,
      force: body.force,
    });
  });

  app.get("/v1/email-guess/:id", { preHandler: [options.apiKeyGuard] }, async (req) => {
    const { id } = paramsSchema.parse(req.params);
    return options.service.get(id);
  });
}
