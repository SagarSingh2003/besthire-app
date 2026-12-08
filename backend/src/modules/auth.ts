import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { hashPassword, verifyPassword, signToken, authenticate, getUser } from "../lib/auth";
import { badRequest, conflict, unauthorized } from "../lib/errors";

const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  name: z.string().min(1),
  // Public registration is candidates/companies only. Admins are seeded.
  role: z.enum(["CANDIDATE", "COMPANY"]),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export async function authRoutes(app: FastifyInstance) {
  app.post("/auth/register", async (req, reply) => {
    const body = registerSchema.parse(req.body);
    const email = body.email.toLowerCase();

    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) throw conflict("An account with this email already exists");

    const user = await prisma.user.create({
      data: {
        email,
        name: body.name,
        role: body.role,
        passwordHash: await hashPassword(body.password),
      },
    });

    if (user.role === "CANDIDATE") {
      await prisma.candidateProfile.create({ data: { userId: user.id } });
    }

    const authUser = { id: user.id, email: user.email, role: user.role };
    return reply.status(201).send({
      token: signToken(authUser),
      user: { id: user.id, email: user.email, name: user.name, role: user.role },
    });
  });

  app.post("/auth/login", async (req, reply) => {
    const body = loginSchema.parse(req.body);
    const user = await prisma.user.findUnique({ where: { email: body.email.toLowerCase() } });
    if (!user || !(await verifyPassword(body.password, user.passwordHash))) {
      throw unauthorized("Invalid email or password");
    }
    const authUser = { id: user.id, email: user.email, role: user.role };
    return reply.send({
      token: signToken(authUser),
      user: { id: user.id, email: user.email, name: user.name, role: user.role },
    });
  });

  app.get(
    "/auth/me",
    { preHandler: [authenticate] },
    async (req) => {
      const authUser = getUser(req);
      const user = await prisma.user.findUnique({
        where: { id: authUser.id },
        select: {
          id: true,
          email: true,
          name: true,
          role: true,
          createdAt: true,
          candidateProfile: true,
          ownedCompany: true,
        },
      });
      if (!user) throw unauthorized();
      return { user };
    },
  );

  // Stateless JWT: logout is a client-side token discard. Kept for API symmetry.
  app.post("/auth/logout", { preHandler: [authenticate] }, async (_req, reply) => {
    return reply.send({ ok: true });
  });
}

export { badRequest };
