import type { FastifyInstance } from "fastify";

/** Liveness probe. Dependencies (DB/Redis) are checked in later stages. */
export async function healthzRoutes(app: FastifyInstance): Promise<void> {
  app.get("/healthz", async () => ({ status: "ok" as const }));
}
