// Minimal in-process SMTP server for verifier tests. It speaks just enough of
// the protocol to answer EHLO/MAIL FROM/RCPT TO, and records every command so a
// test can assert the verifier never sent DATA.

import net from "node:net";

export interface FakeSmtpOptions {
  /** Exact addresses accepted at RCPT TO. */
  accepted?: string[];
  /** Accept every address (catch-all server). */
  catchAll?: boolean;
  /** Addresses answered with 4xx (greylisting). */
  greylisted?: string[];
  /** Reject every RCPT TO with 550. */
  rejectAll?: boolean;
  /** Delay before answering RCPT TO, to exercise concurrency limits. */
  rcptDelayMs?: number;
}

export interface FakeSmtp {
  port: number;
  commands: string[];
  /** Highest number of RCPT commands being processed at the same time. */
  maxConcurrentRcpt: number;
  close(): Promise<void>;
}

export async function startFakeSmtp(options: FakeSmtpOptions = {}): Promise<FakeSmtp> {
  const accepted = new Set((options.accepted ?? []).map((a) => a.toLowerCase()));
  const greylisted = new Set((options.greylisted ?? []).map((a) => a.toLowerCase()));
  const commands: string[] = [];
  const sockets = new Set<net.Socket>();
  let activeRcpt = 0;
  let maxConcurrentRcpt = 0;

  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.write("220 fake.local ESMTP\r\n");

    let buffer = "";
    socket.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      for (;;) {
        const idx = buffer.indexOf("\r\n");
        if (idx < 0) break;
        const line = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        commands.push(line);
        const upper = line.toUpperCase();

        if (upper.startsWith("EHLO") || upper.startsWith("HELO")) {
          socket.write("250-fake.local\r\n250 8BITMIME\r\n");
        } else if (upper.startsWith("MAIL FROM")) {
          socket.write("250 2.1.0 OK\r\n");
        } else if (upper.startsWith("RCPT TO")) {
          const email = line.match(/<([^>]+)>/)?.[1]?.toLowerCase() ?? "";
          activeRcpt += 1;
          maxConcurrentRcpt = Math.max(maxConcurrentRcpt, activeRcpt);
          const respond = () => {
            activeRcpt -= 1;
            if (greylisted.has(email)) socket.write("451 4.7.1 Greylisted, try again\r\n");
            else if (options.rejectAll) socket.write("550 5.1.1 No such user\r\n");
            else if (options.catchAll || accepted.has(email)) socket.write("250 2.1.5 OK\r\n");
            else socket.write("550 5.1.1 No such user\r\n");
          };
          if (options.rcptDelayMs) setTimeout(respond, options.rcptDelayMs);
          else respond();
        } else if (upper.startsWith("QUIT")) {
          socket.write("221 Bye\r\n");
          socket.end();
        } else if (upper.startsWith("DATA")) {
          // The verifier must never get here; answer so a buggy client can finish.
          socket.write("354 Go ahead\r\n");
        } else {
          socket.write("250 OK\r\n");
        }
      }
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (typeof address !== "object" || address === null) throw new Error("fake SMTP has no port");

  return {
    port: address.port,
    commands,
    get maxConcurrentRcpt() {
      return maxConcurrentRcpt;
    },
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}

/** A port that was just free (used to simulate an unreachable MX). */
export async function unusedPort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  if (typeof address !== "object" || address === null) throw new Error("no port");
  return address.port;
}
