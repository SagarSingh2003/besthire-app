import type { FastifyInstance } from "fastify";

export interface MetricsCollector {
  render(): Promise<string>;
}

/** Prometheus scrape endpoint (text exposition format). */
export async function metricsRoutes(
  app: FastifyInstance,
  options: { collector: MetricsCollector },
): Promise<void> {
  app.get("/metrics", async (_req, reply) => {
    const body = await options.collector.render();
    return reply.type("text/plain; version=0.0.4; charset=utf-8").send(body);
  });
}
