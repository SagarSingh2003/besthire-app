import pino from "pino";
import { afterAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/api/app.js";

const app = buildApp({ logger: pino({ level: "silent" }) });

afterAll(async () => {
  await app.close();
});

describe("GET /healthz", () => {
  it("returns ok", async () => {
    const response = await app.inject({ method: "GET", url: "/healthz" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: "ok" });
  });
});
