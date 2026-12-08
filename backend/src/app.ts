import Fastify, { type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import { ZodError } from "zod";
import { Prisma } from "@prisma/client";
import { env } from "./config";
import { AppError } from "./lib/errors";
import { authRoutes } from "./modules/auth";
import { candidateRoutes } from "./modules/candidates";
import { companyRoutes } from "./modules/companies";
import { publicJobRoutes } from "./modules/jobs";
import { applicationRoutes } from "./modules/applications";
import { hireRoutes } from "./modules/hires";
import { adminRoutes } from "./modules/admin";
import { notificationRoutes } from "./modules/notifications";
import { resumeRoutes } from "./modules/resume";
import { calibrationRoutes } from "./modules/calibration";
import { outreachRoutes } from "./modules/outreach";
import { chatRoutes } from "./modules/chat";

export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({ logger: true });

  await app.register(cors, {
    origin: env.CORS_ORIGIN === "*" ? true : env.CORS_ORIGIN,
  });

  await app.register(swagger, {
    openapi: {
      info: {
        title: "BestHire API",
        description:
          "Proof-of-work hiring platform (PoC). Companies pay BestHire 10% of annual salary for hires made through the platform; candidates use it free.",
        version: "0.1.0",
      },
      components: {
        securitySchemes: {
          bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
        },
      },
    },
  });
  await app.register(swaggerUi, { routePrefix: "/docs" });

  app.setErrorHandler((error, req, reply) => {
    if (error instanceof AppError) {
      return reply
        .status(error.statusCode)
        .send({ error: error.message, ...(error.details !== undefined ? { details: error.details } : {}) });
    }
    if (error instanceof ZodError) {
      return reply.status(400).send({
        error: "Validation failed",
        details: error.flatten().fieldErrors,
      });
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === "P2002") {
        return reply.status(409).send({ error: "A record with this unique value already exists" });
      }
      if (error.code === "P2025") {
        return reply.status(404).send({ error: "Resource not found" });
      }
    }
    req.log.error(error);
    return reply.status(500).send({ error: "Internal server error" });
  });

  app.setNotFoundHandler((req, reply) => {
    return reply.status(404).send({ error: `Route ${req.method} ${req.url} not found` });
  });

  app.get("/health", async () => ({ ok: true, service: "besthire-api", timestamp: new Date().toISOString() }));
  app.get("/", async () => ({
    name: "BestHire API",
    version: "0.1.0",
    docs: "/docs",
    openapi: "/docs/json",
    health: "/health",
  }));

  await app.register(
    async (api) => {
      await authRoutes(api);
      await candidateRoutes(api);
      await companyRoutes(api);
      await publicJobRoutes(api);
      await applicationRoutes(api);
      await hireRoutes(api);
      await adminRoutes(api);
      await notificationRoutes(api);
      await resumeRoutes(api);
      await calibrationRoutes(api);
      await outreachRoutes(api);
      await chatRoutes(api);
    },
    { prefix: "/api" },
  );

  return app;
}
