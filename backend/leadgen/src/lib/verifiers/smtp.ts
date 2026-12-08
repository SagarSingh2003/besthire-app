// SMTP mailbox verification: MX lookup, then a RCPT TO probe (never DATA).
// A random gibberish address at the same domain detects catch-all servers.
// 4xx answers are greylisted (retry later), never invalid.

import net from "node:net";
import dns from "node:dns/promises";
import type { VerificationResult, Verifier } from "../email/types.js";

export interface MxRecord {
  exchange: string;
  priority: number;
}

export interface SmtpVerifierOptions {
  port?: number;
  timeoutMs?: number;
  /** Max simultaneous SMTP sessions per MX host. */
  maxPerMx?: number;
  /** Consecutive network failures before the MX circuit opens. */
  breakerThreshold?: number;
  /** How long an open circuit stays open. */
  breakerCooldownMs?: number;
  heloName?: string;
  resolveMx?: (domain: string) => Promise<MxRecord[]>;
  resolveHost?: (host: string) => Promise<string[]>;
  randomLocal?: () => string;
  now?: () => number;
}

interface ProbeOutcome {
  /** true = RCPT accepted, false = RCPT rejected, null = inconclusive. */
  accepted: boolean | null;
  code?: number;
  greylisted?: boolean;
  networkError?: boolean;
  detail: string;
}

interface BreakerState {
  failures: number;
  openUntil: number;
}

/** Simple FIFO semaphore with a hard concurrency limit. */
class Semaphore {
  private active = 0;
  private readonly queue: Array<() => void> = [];

  constructor(private readonly limit: number) {}

  async acquire(): Promise<void> {
    if (this.active < this.limit) {
      this.active++;
      return;
    }
    await new Promise<void>((resolve) => this.queue.push(resolve));
  }

  release(): void {
    const next = this.queue.shift();
    // Hand the slot straight to the next waiter so nobody can slip in between.
    if (next) next();
    else this.active--;
  }
}

const MX_CACHE_TTL_MS = 5 * 60 * 1000;

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Maps an MX hostname to a mail provider name (recorded as mx_provider). */
export function providerForHost(host: string): string {
  const h = host.toLowerCase();
  if (/google(mail)?\.com$|aspmx\.l\.google|google\.com$/.test(h)) return "google";
  if (/outlook\.com$|office365|protection\.outlook|microsoft/.test(h)) return "microsoft";
  if (/yahoodns|yahoo\.com$/.test(h)) return "yahoo";
  if (/zoho/.test(h)) return "zoho";
  if (/mimecast/.test(h)) return "mimecast";
  if (/proofpoint|pphosted/.test(h)) return "proofpoint";
  if (/secureserver|godaddy/.test(h)) return "godaddy";
  if (/qq\.com$|tencent/.test(h)) return "tencent";
  if (/yandex/.test(h)) return "yandex";
  if (/icloud|apple/.test(h)) return "apple";
  if (/barracuda/.test(h)) return "barracuda";
  return "other";
}

/** Reads one (possibly multi-line) SMTP reply. */
function readReply(
  socket: net.Socket,
  timeoutMs: number,
): Promise<{ code: number; text: string }> {
  return new Promise((resolve, reject) => {
    let buffer = "";
    const lines: string[] = [];
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("SMTP read timeout"));
    }, timeoutMs);

    const cleanup = () => {
      clearTimeout(timer);
      socket.removeListener("data", onData);
      socket.removeListener("error", onError);
      socket.removeListener("close", onClose);
    };
    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };
    const onClose = () => {
      cleanup();
      reject(new Error("SMTP connection closed"));
    };
    const onData = (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      for (;;) {
        const idx = buffer.indexOf("\n");
        if (idx < 0) return;
        const line = buffer.slice(0, idx).replace(/\r$/, "");
        buffer = buffer.slice(idx + 1);
        lines.push(line);
        // "250 text" ends a reply; "250-text" continues it.
        if (/^\d{3} /.test(line)) {
          cleanup();
          resolve({ code: Number(line.slice(0, 3)), text: lines.join("\n") });
          return;
        }
      }
    };

    socket.on("data", onData);
    socket.once("error", onError);
    socket.once("close", onClose);
  });
}

function defaultConnect(host: string, port: number, timeoutMs: number): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error(`connect timeout to ${host}:${port}`));
    }, timeoutMs);
    socket.once("connect", () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.once("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

export class SmtpVerifier implements Verifier {
  readonly name = "smtp";

  private readonly port: number;
  private readonly timeoutMs: number;
  private readonly maxPerMx: number;
  private readonly breakerThreshold: number;
  private readonly breakerCooldownMs: number;
  private readonly heloName: string;
  private readonly resolveMxImpl: (domain: string) => Promise<MxRecord[]>;
  private readonly resolveHostImpl: (host: string) => Promise<string[]>;
  private readonly randomLocal: () => string;
  private readonly now: () => number;

  private readonly mxCache = new Map<string, { records: MxRecord[]; expiresAt: number }>();
  private readonly semaphores = new Map<string, Semaphore>();
  private readonly breakers = new Map<string, BreakerState>();

  constructor(options: SmtpVerifierOptions = {}) {
    this.port = options.port ?? 25;
    this.timeoutMs = options.timeoutMs ?? 10_000;
    this.maxPerMx = options.maxPerMx ?? 2;
    this.breakerThreshold = options.breakerThreshold ?? 3;
    this.breakerCooldownMs = options.breakerCooldownMs ?? 60_000;
    this.heloName = options.heloName ?? "besthire-verify.local";
    this.resolveMxImpl = options.resolveMx ?? ((domain) => dns.resolveMx(domain));
    this.resolveHostImpl = options.resolveHost ?? ((host) => dns.resolve4(host));
    this.randomLocal =
      options.randomLocal ??
      (() => {
        const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
        let out = "";
        for (let i = 0; i < 12; i++) {
          out += chars.charAt(Math.floor(Math.random() * chars.length));
        }
        return out;
      });
    this.now = options.now ?? Date.now;
  }

  // --- MX knowledge ---------------------------------------------------------

  private async lookupMx(domain: string): Promise<MxRecord[]> {
    const cached = this.mxCache.get(domain);
    if (cached && cached.expiresAt > this.now()) return cached.records;

    let records: MxRecord[] = [];
    try {
      records = await this.resolveMxImpl(domain);
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (code !== "ENODATA" && code !== "ENOTFOUND") throw err;
    }
    records = records
      .filter((r) => Boolean(r.exchange))
      .sort((a, b) => a.priority - b.priority);

    // RFC 5321: with no MX, the domain's A record is the implicit mail host.
    if (records.length === 0) {
      try {
        const hosts = await this.resolveHostImpl(domain);
        if (hosts.length > 0) records = [{ exchange: domain, priority: 0 }];
      } catch {
        // no A record either: leave empty.
      }
    }

    this.mxCache.set(domain, { records, expiresAt: this.now() + MX_CACHE_TTL_MS });
    return records;
  }

  /** Cheap provider lookup for callers that want to pick a verifier up front. */
  async mxProviderFor(domain: string): Promise<string | null> {
    try {
      const mx = await this.lookupMx(domain.toLowerCase());
      const primary = mx[0];
      return primary ? providerForHost(primary.exchange) : null;
    } catch {
      return null;
    }
  }

  // --- Circuit breaker + concurrency ---------------------------------------

  private isCircuitOpen(host: string): boolean {
    const state = this.breakers.get(host);
    return Boolean(state && state.openUntil > this.now());
  }

  private recordFailure(host: string): void {
    const state = this.breakers.get(host) ?? { failures: 0, openUntil: 0 };
    state.failures += 1;
    if (state.failures >= this.breakerThreshold) {
      state.openUntil = this.now() + this.breakerCooldownMs;
      state.failures = 0;
    }
    this.breakers.set(host, state);
  }

  private recordSuccess(host: string): void {
    this.breakers.delete(host);
  }

  private semaphoreFor(host: string): Semaphore {
    let sem = this.semaphores.get(host);
    if (!sem) {
      sem = new Semaphore(this.maxPerMx);
      this.semaphores.set(host, sem);
    }
    return sem;
  }

  // --- SMTP session ---------------------------------------------------------

  private async command(
    socket: net.Socket,
    line: string,
    timeoutMs = this.timeoutMs,
  ): Promise<{ code: number; text: string }> {
    socket.write(`${line}\r\n`);
    return readReply(socket, timeoutMs);
  }

  private async probe(host: string, email: string): Promise<ProbeOutcome> {
    let socket: net.Socket;
    try {
      socket = await defaultConnect(host, this.port, this.timeoutMs);
    } catch (err) {
      return { accepted: null, networkError: true, detail: `connect failed: ${errorMessage(err)}` };
    }

    try {
      const greeting = await readReply(socket, this.timeoutMs);
      if (greeting.code !== 220) {
        return {
          accepted: null,
          networkError: greeting.code >= 500,
          detail: `greeting ${greeting.code}`,
        };
      }

      let ehlo = await this.command(socket, `EHLO ${this.heloName}`);
      if (ehlo.code >= 500) ehlo = await this.command(socket, `HELO ${this.heloName}`);
      if (ehlo.code >= 400) return { accepted: null, detail: `HELO ${ehlo.code}` };

      const domain = email.slice(email.lastIndexOf("@") + 1);
      const mailFrom = await this.command(socket, `MAIL FROM:<verify@${domain}>`);
      if (mailFrom.code >= 400) return { accepted: null, detail: `MAIL FROM ${mailFrom.code}` };

      const rcpt = await this.command(socket, `RCPT TO:<${email}>`);
      // Deliberately never send DATA: the mailbox is probed, not delivered to.
      try {
        socket.write("QUIT\r\n");
      } catch {
        // socket may already be gone; nothing to do.
      }

      if (rcpt.code >= 200 && rcpt.code < 300) {
        return { accepted: true, code: rcpt.code, detail: `RCPT ${rcpt.code}` };
      }
      if (rcpt.code >= 400 && rcpt.code < 500) {
        return {
          accepted: null,
          greylisted: true,
          code: rcpt.code,
          detail: `RCPT ${rcpt.code} (greylisted, retry later)`,
        };
      }
      return { accepted: false, code: rcpt.code, detail: `RCPT ${rcpt.code}` };
    } catch (err) {
      return { accepted: null, networkError: true, detail: errorMessage(err) };
    } finally {
      socket.destroy();
    }
  }

  /** Runs a probe under the per-MX semaphore and breaker bookkeeping. */
  private async guardedProbe(
    host: string,
    email: string,
  ): Promise<ProbeOutcome & { circuitOpen?: boolean }> {
    if (this.isCircuitOpen(host)) {
      return {
        accepted: null,
        circuitOpen: true,
        detail: `circuit open for MX ${host} (blocked/throttled)`,
      };
    }
    const sem = this.semaphoreFor(host);
    await sem.acquire();
    try {
      const outcome = await this.probe(host, email);
      if (outcome.networkError) this.recordFailure(host);
      else this.recordSuccess(host);
      return outcome;
    } finally {
      sem.release();
    }
  }

  // --- Verifier interface ---------------------------------------------------

  async verify(email: string): Promise<VerificationResult> {
    const normalized = email.trim().toLowerCase();
    const at = normalized.lastIndexOf("@");
    if (at <= 0 || at === normalized.length - 1) {
      return { status: "invalid", detail: "malformed address" };
    }
    const domain = normalized.slice(at + 1);

    let mx: MxRecord[];
    try {
      mx = await this.lookupMx(domain);
    } catch (err) {
      return { status: "unknown", detail: `MX lookup failed: ${errorMessage(err)}` };
    }
    if (mx.length === 0) return { status: "invalid", detail: "no mail servers for domain" };

    const primary = mx[0];
    const mxProvider = primary ? providerForHost(primary.exchange) : null;
    let lastInconclusive: ProbeOutcome | null = null;

    for (const record of mx) {
      const host = record.exchange;
      const outcome = await this.guardedProbe(host, normalized);

      if (outcome.circuitOpen) {
        return { status: "unknown", detail: outcome.detail, mxProvider };
      }
      if (outcome.networkError) {
        lastInconclusive = outcome;
        continue; // fail over to the next MX
      }
      if (outcome.greylisted) {
        return { status: "greylisted", detail: outcome.detail, mxProvider };
      }
      if (outcome.accepted === false) {
        return {
          status: outcome.code === 552 ? "risky" : "invalid",
          detail: outcome.detail,
          mxProvider,
        };
      }
      if (outcome.accepted === true) {
        // Catch-all check: a random address that cannot exist must be rejected.
        const gibberish = `${this.randomLocal()}@${domain}`;
        const catchAllProbe = await this.guardedProbe(host, gibberish);
        if (catchAllProbe.accepted === true) {
          return {
            status: "risky", // a catch-all domain never yields valid
            detail: `catch-all domain (${outcome.detail})`,
            mxProvider,
            catchAll: true,
          };
        }
        return { status: "valid", detail: outcome.detail, mxProvider, catchAll: false };
      }
      lastInconclusive = outcome;
    }

    return {
      status: "unknown",
      detail: lastInconclusive?.detail ?? "all MX hosts inconclusive",
      mxProvider,
    };
  }
}
