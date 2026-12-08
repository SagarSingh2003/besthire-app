import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import type { FastifyRequest } from "fastify";
import type { Role } from "@prisma/client";
import { env } from "../config";
import { unauthorized, forbidden } from "./errors";

export interface AuthUser {
  id: string;
  email: string;
  role: Role;
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 12);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export function signToken(user: AuthUser): string {
  return jwt.sign(
    { sub: user.id, email: user.email, role: user.role },
    env.JWT_SECRET,
    { expiresIn: env.JWT_EXPIRES_IN } as jwt.SignOptions,
  );
}

/** Reads the authenticated user attached by `authenticate`. Throws 401 if absent. */
export function getUser(req: FastifyRequest): AuthUser {
  const user = (req as unknown as { user?: AuthUser }).user;
  if (!user) throw unauthorized();
  return user;
}

/** Fastify preHandler: verifies the Bearer token and attaches req.user. */
export async function authenticate(req: FastifyRequest): Promise<void> {
  const header = req.headers.authorization ?? "";
  const [scheme, token] = header.split(" ");
  if (scheme !== "Bearer" || !token) throw unauthorized("Missing Bearer token");
  try {
    const decoded = jwt.verify(token, env.JWT_SECRET) as {
      sub: string;
      email: string;
      role: Role;
    };
    (req as unknown as { user: AuthUser }).user = {
      id: decoded.sub,
      email: decoded.email,
      role: decoded.role,
    };
  } catch {
    throw unauthorized("Invalid or expired token");
  }
}

/** Builds a preHandler that requires authentication *and* one of the given roles. */
export function requireRole(...roles: Role[]) {
  return async (req: FastifyRequest): Promise<void> => {
    await authenticate(req);
    const user = getUser(req);
    if (!roles.includes(user.role)) {
      throw forbidden(`This endpoint requires role: ${roles.join(" or ")}`);
    }
  };
}
