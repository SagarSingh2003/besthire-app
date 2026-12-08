import net from "node:net";
import { describe, expect, it } from "vitest";
import { checkTcp } from "../src/lib/alerts/connectivity.js";

describe("checkTcp", () => {
  it("detects open and closed ports", async () => {
    const server = net.createServer();
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const address = server.address();
    if (typeof address !== "object" || address === null) throw new Error("no port");
    const port = address.port;

    expect(await checkTcp("127.0.0.1", port, 500)).toBe(true);

    await new Promise<void>((resolve) => server.close(() => resolve()));
    expect(await checkTcp("127.0.0.1", port, 500)).toBe(false);
  });
});
