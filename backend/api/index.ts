// Vercel serverless entry point.
//
// src/server.ts is for a long-running host (it calls app.listen); Vercel needs
// a handler instead. We build the Fastify app once per function instance, wait
// for plugins/routes to be ready, then hand each raw request to Fastify's HTTP
// server. vercel.json rewrites every path here.
import type { IncomingMessage, ServerResponse } from "node:http";
import { buildApp } from "../src/app";

let appPromise: ReturnType<typeof buildApp> | null = null;

function getApp() {
  if (!appPromise) {
    appPromise = buildApp().then(async (app) => {
      await app.ready();
      return app;
    });
  }
  return appPromise;
}

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const app = await getApp();
  app.server.emit("request", req, res);
}
