import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { QUEUE_NAMES } from "../../lib/queues/names.js";
import type { QueueAdmin } from "../../lib/queues/admin.js";
import type { StatusProvider } from "../../lib/status.js";

export interface AdminRoutesOptions {
  apiKeyGuard: (req: FastifyRequest) => Promise<void>;
  queueAdmin: QueueAdmin;
  statusProvider: StatusProvider;
}

const dlqQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(50),
});
const dlqParamsSchema = z.object({ id: z.string().min(1).max(200) });
const queueParamsSchema = z.object({ name: z.enum(QUEUE_NAMES) });

/** Operational endpoints: status snapshot + dead-letter/queue controls. */
export async function adminRoutes(
  app: FastifyInstance,
  options: AdminRoutesOptions,
): Promise<void> {
  const guard = options.apiKeyGuard;

  app.get("/v1/status", { preHandler: [guard] }, async () => options.statusProvider.snapshot());

  app.get("/v1/admin/dlq", { preHandler: [guard] }, async (req) => {
    const { limit } = dlqQuerySchema.parse(req.query);
    return { jobs: await options.queueAdmin.listDeadLetters(limit) };
  });

  app.post("/v1/admin/dlq/:id/replay", { preHandler: [guard] }, async (req) => {
    const { id } = dlqParamsSchema.parse(req.params);
    return options.queueAdmin.replay(id);
  });

  app.post("/v1/admin/queues/:name/pause", { preHandler: [guard] }, async (req) => {
    const { name } = queueParamsSchema.parse(req.params);
    await options.queueAdmin.pause(name);
    return { ok: true, queue: name, paused: true };
  });

  app.post("/v1/admin/queues/:name/resume", { preHandler: [guard] }, async (req) => {
    const { name } = queueParamsSchema.parse(req.params);
    await options.queueAdmin.resume(name);
    return { ok: true, queue: name, paused: false };
  });
}
