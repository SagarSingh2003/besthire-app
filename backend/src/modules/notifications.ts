import type { FastifyInstance } from "fastify";
import { prisma } from "../lib/prisma";
import { authenticate, getUser } from "../lib/auth";
import { notFound } from "../lib/errors";

export async function notificationRoutes(app: FastifyInstance) {
  app.get("/notifications", { preHandler: [authenticate] }, async (req) => {
    const user = getUser(req);
    const query = req.query as { unreadOnly?: string };
    const notifications = await prisma.notification.findMany({
      where: { userId: user.id, ...(query.unreadOnly === "true" ? { isRead: false } : {}) },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    return { notifications };
  });

  app.patch("/notifications/:id/read", { preHandler: [authenticate] }, async (req) => {
    const user = getUser(req);
    const { id } = req.params as { id: string };
    const existing = await prisma.notification.findFirst({ where: { id, userId: user.id } });
    if (!existing) throw notFound("Notification not found");
    const notification = await prisma.notification.update({ where: { id }, data: { isRead: true } });
    return { notification };
  });

  app.post("/notifications/read-all", { preHandler: [authenticate] }, async (req) => {
    const user = getUser(req);
    await prisma.notification.updateMany({ where: { userId: user.id, isRead: false }, data: { isRead: true } });
    return { ok: true };
  });
}
