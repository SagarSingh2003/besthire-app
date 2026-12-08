import Fastify from "fastify";
import type { FastifyBaseLogger, FastifyInstance } from "fastify";
import { ZodError } from "zod";
import { healthzRoutes } from "./routes/healthz.js";
import { emailGuessRoutes } from "./routes/email-guess.js";
import { adminRoutes } from "./routes/admin.js";
import { companyRoutes } from "./routes/companies.js";
import { suppressionRoutes } from "./routes/suppressions.js";
import { metricsRoutes } from "./routes/metrics.js";
import type { MetricsCollector } from "./routes/metrics.js";
import { createApiKeyGuard } from "../lib/api-key.js";
import { ApiError } from "../lib/errors.js";
import type { EmailGuessService } from "../lib/email/email-guess-service.js";
import type { QueueAdmin } from "../lib/queues/admin.js";
import type { StatusProvider } from "../lib/status.js";
import type { CompanyReadStore } from "../lib/api/companies.js";
import type { SuppressionStore } from "../lib/api/suppressions.js";

export interface PublicApiOptions {
  companies: CompanyReadStore;
  suppressions: SuppressionStore;
  metrics: MetricsCollector;
}

export interface BuildAppOptions {
  logger: FastifyBaseLogger;
  /** Shared API keys for the email + admin + company APIs. */
  apiKeys?: string[];
  rateLimitPerMinute?: number;
  emailGuess?: { service: EmailGuessService };
  admin?: { queueAdmin: QueueAdmin; statusProvider: StatusProvider };
  publicApi?: PublicApiOptions;
}

/** Builds the HTTP app without binding a port, so tests can use `inject`. */
export function buildApp({
  logger,
  apiKeys = [],
  rateLimitPerMinute = 60,
  emailGuess,
  admin,
  publicApi,
}: BuildAppOptions): FastifyInstance {
  const app = Fastify({ loggerInstance: logger });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ApiError) {
      return reply.status(error.statusCode).send({
        error: error.message,
        ...(error.details !== undefined ? { details: error.details } : {}),
      });
    }
    if (error instanceof ZodError) {
      return reply.status(400).send({
        error: "Validation failed",
        details: error.flatten().fieldErrors,
      });
    }
    request.log.error(error);
    return reply.status(500).send({ error: "Internal server error" });
  });

  app.register(healthzRoutes);

  // One guard instance for every protected route, so a key's rate limit is
  // shared across /v1 endpoints instead of doubled.
  const guard =
    emailGuess || admin || publicApi
      ? createApiKeyGuard({ apiKeys, limitPerMinute: rateLimitPerMinute })
      : undefined;

  if (emailGuess && guard) {
    app.register(emailGuessRoutes, { service: emailGuess.service, apiKeyGuard: guard });
  }
  if (admin && guard) {
    app.register(adminRoutes, {
      queueAdmin: admin.queueAdmin,
      statusProvider: admin.statusProvider,
      apiKeyGuard: guard,
    });
  }
  if (publicApi) {
    if (guard) {
      app.register(companyRoutes, {
        store: publicApi.companies,
        suppression: publicApi.suppressions,
        apiKeyGuard: guard,
      });
      app.register(suppressionRoutes, {
        store: publicApi.suppressions,
        apiKeyGuard: guard,
      });
    }
    // Scrape endpoint: no API key, keep it on the internal network.
    app.register(metricsRoutes, { collector: publicApi.metrics });
  }
  return app;
}
