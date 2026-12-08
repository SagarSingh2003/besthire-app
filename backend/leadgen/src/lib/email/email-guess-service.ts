// Email finder application service: builds the ladder, persists the request,
// returns immediately, and verifies candidates in the background.

import { badRequest, notFound } from "../errors.js";
import { nameToken, normalizeDomain } from "./patterns.js";
import {
  buildLadder,
  confidenceFor,
  effectiveStatus,
  needsContact,
} from "./tiers.js";
import type { Candidate, EmailTier, Verifier, VerificationResult } from "./types.js";
import type {
  DomainPatternPatch,
  EmailGuessStatus,
  EmailGuessStore,
  EmailStatus,
  FounderEmailRecord,
  StoredCandidate,
  StoredRequest,
} from "./store.js";

export interface EmailGuessQueue {
  enqueue(task: () => Promise<void>): void;
}

export interface EmailGuessServiceOptions {
  store: EmailGuessStore;
  verifier: Verifier;
  queue: EmailGuessQueue;
  cacheDays?: number;
  maxCandidatesToVerify?: number;
  now?: () => Date;
  /** Observability: one call per SMTP/third-party probe (latency metrics). */
  onProbe?: (info: {
    email: string;
    ms: number;
    status: VerificationResult["status"];
    catchAll: boolean;
  }) => void;
  /** Called once background verification of a request is finished. */
  onVerified?: (info: {
    requestId: string;
    domain: string;
    best: GuessCandidateView | null;
  }) => void | Promise<void>;
}

export interface SubmitInput {
  firstName: string;
  lastName: string;
  domain: string;
  force?: boolean;
}

export interface GuessCandidateView {
  email: string;
  tier: EmailTier;
  confidence: number;
  flagged: boolean;
  pattern: string | null;
  source: string | null;
  suppressed: boolean;
  status: EmailStatus;
  verifiedBy: string | null;
  verifiedAt: string | null;
}

export interface GuessResponse {
  id: string;
  cached: boolean;
  firstName: string;
  lastName: string;
  domain: string;
  status: EmailGuessStatus;
  needsContact: boolean;
  best: GuessCandidateView | null;
  candidates: GuessCandidateView[];
  createdAt: string;
  expiresAt: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Maps a verifier answer onto the persisted email_status enum. */
export function toDbStatus(result: VerificationResult, catchAll: boolean): EmailStatus {
  if (catchAll && (result.status === "valid" || result.catchAll)) return "catch_all";
  switch (result.status) {
    case "valid":
      return "valid";
    case "invalid":
      return "invalid";
    case "greylisted":
      return "greylisted";
    case "risky":
      return "risky";
    default:
      return "unknown";
  }
}

function viewNeedsContact(best: GuessCandidateView | null): boolean {
  return needsContact(best);
}

/** Prefer a valid rung; otherwise the best rung that was not proven invalid. */
export function bestView(candidates: GuessCandidateView[]): GuessCandidateView | null {
  const visible = candidates.filter((c) => !c.suppressed);
  return (
    visible.find((c) => c.status === "valid") ??
    visible.find((c) => c.status !== "invalid") ??
    visible[0] ??
    null
  );
}

export class EmailGuessService {
  private readonly store: EmailGuessStore;
  private readonly verifier: Verifier;
  private readonly queue: EmailGuessQueue;
  private readonly cacheDays: number;
  private readonly maxCandidatesToVerify: number;
  private readonly now: () => Date;
  private readonly onProbe?: EmailGuessServiceOptions["onProbe"];
  private readonly onVerified?: EmailGuessServiceOptions["onVerified"];

  constructor(options: EmailGuessServiceOptions) {
    this.store = options.store;
    this.verifier = options.verifier;
    this.queue = options.queue;
    this.cacheDays = options.cacheDays ?? 30;
    this.maxCandidatesToVerify = options.maxCandidatesToVerify ?? 5;
    this.now = options.now ?? (() => new Date());
    this.onProbe = options.onProbe;
    this.onVerified = options.onVerified;
  }

  // --- public API -----------------------------------------------------------

  async submit(input: SubmitInput): Promise<GuessResponse> {
    const firstName = input.firstName.trim();
    const lastName = input.lastName.trim();
    const domain = normalizeDomain(input.domain);
    if (!domain) throw badRequest("Invalid domain", { domain: input.domain });

    if (!input.force) {
      const cached = await this.store.findCachedRequest(firstName, lastName, domain);
      if (cached) return this.toResponse(cached, true);
    }

    // Suppression is honored before any probe leaves the machine.
    if (await this.store.isSuppressed(domain)) {
      const request = await this.store.createRequest({
        firstName,
        lastName,
        domain,
        status: "suppressed",
        needsContact: true,
        bestEmail: null,
        bestTier: null,
        bestConfidence: null,
        candidates: [],
        expiresAt: this.expiry(),
      });
      return this.toResponse(request, false);
    }

    const context = await this.store.loadDomainContext(domain);
    const first = nameToken(firstName);
    const last = nameToken(lastName);
    const matchesName = (email: string): boolean => {
      const local = email.split("@")[0]?.toLowerCase() ?? "";
      return (first.length > 0 && local.includes(first)) || (last.length > 0 && local.includes(last));
    };
    const founderAddresses = context.founderAddresses.filter(matchesName);
    const siteAddresses = [
      ...context.siteAddresses,
      ...context.founderAddresses.filter((email) => !matchesName(email)),
    ];

    const ladder = buildLadder({
      firstName,
      lastName,
      domain,
      founderAddresses,
      siteAddresses,
      domainPattern: context.domainPattern,
    });

    const candidates: StoredCandidate[] = [];
    for (const candidate of ladder) {
      const suppressed = await this.store.isSuppressed(candidate.email);
      candidates.push({
        email: candidate.email,
        tier: candidate.tier,
        confidence: candidate.confidence,
        flagged: candidate.flagged,
        pattern: candidate.pattern,
        source: candidate.source,
        suppressed,
      });
    }

    const best = this.bestStored(candidates);
    const request = await this.store.createRequest({
      firstName,
      lastName,
      domain,
      status: "pending",
      needsContact: needsContact(best),
      bestEmail: best?.email ?? null,
      bestTier: best?.tier ?? null,
      bestConfidence: best?.confidence ?? null,
      candidates,
      expiresAt: this.expiry(),
    });

    if (candidates.some((c) => !c.suppressed)) {
      this.queue.enqueue(() => this.verifyRequest(request.id));
      return this.toResponse(request, false);
    }

    await this.store.updateRequest(request.id, { status: "completed" });
    return this.toResponse({ ...request, status: "completed" }, false);
  }

  async get(id: string): Promise<GuessResponse> {
    const request = await this.store.getRequest(id);
    if (!request) throw notFound("Email guess request not found");
    return this.toResponse(request, false);
  }

  // --- background verification ---------------------------------------------

  private async verifyRequest(requestId: string): Promise<void> {
    try {
      await this.runVerification(requestId);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await this.store
        .updateRequest(requestId, { status: "failed", error: message })
        .catch(() => undefined);
      throw err;
    }
  }

  private async runVerification(requestId: string): Promise<void> {
    const request = await this.store.getRequest(requestId);
    if (!request || request.status !== "pending") return;
    await this.store.updateRequest(requestId, { status: "verifying" });

    const context = await this.store.loadDomainContext(request.domain);
    const records = await this.store.getEmails(request.candidates.map((c) => c.email));
    const byEmail = new Map(records.map((r) => [r.email, r]));

    let catchAll = context.domainPattern?.catchAll ?? false;
    let mxProvider = context.domainPattern?.mxProvider ?? null;
    let probes = 0;

    for (const candidate of request.candidates) {
      if (candidate.suppressed) continue;
      if (probes >= this.maxCandidatesToVerify) break;

      const existing = byEmail.get(candidate.email);
      if (existing && ["valid", "invalid", "catch_all"].includes(existing.status)) continue;

      probes += 1;
      const probeStarted = Date.now();
      const result = await this.verifier.verify(candidate.email);
      this.onProbe?.({
        email: candidate.email,
        ms: Date.now() - probeStarted,
        status: result.status,
        catchAll: Boolean(result.catchAll),
      });
      if (result.catchAll) catchAll = true;
      if (result.mxProvider) mxProvider = result.mxProvider;

      const status = effectiveStatus(result.status, catchAll);
      const dbStatus = toDbStatus(result, catchAll);
      if (dbStatus === "catch_all") catchAll = true;

      const evidenceCount =
        candidate.pattern && context.domainPattern?.pattern === candidate.pattern
          ? context.domainPattern.evidenceCount
          : 0;
      const confidence = confidenceFor(candidate.tier, {
        patternEvidence: evidenceCount,
        verification: status,
        catchAll,
      });

      const founder = context.founders.find(
        (f) =>
          nameToken(f.firstName) === nameToken(request.firstName) &&
          nameToken(f.lastName) === nameToken(request.lastName),
      );

      await this.store.upsertEmail({
        founderId: founder?.id ?? null,
        firstName: request.firstName,
        lastName: request.lastName,
        domain: request.domain,
        email: candidate.email,
        tier: candidate.tier,
        status: dbStatus,
        confidence,
        pattern: candidate.pattern ?? null,
        verifiedBy: this.verifier.name,
        verifiedAt: this.now(),
      });
      byEmail.set(candidate.email, {
        email: candidate.email,
        tier: candidate.tier,
        status: dbStatus,
        confidence,
        pattern: candidate.pattern ?? null,
        verifiedBy: this.verifier.name,
        verifiedAt: this.now(),
      });

      if (dbStatus === "valid") {
        await this.store.updateDomainPattern(request.domain, {
          pattern: candidate.pattern ?? null,
          evidenceIncrement: 1,
        });
        // A confirmed founder/site-pattern address is the answer; stop probing.
        if (candidate.tier === "site_founder" || candidate.tier === "site_pattern") break;
      }
    }

    const patternPatch: DomainPatternPatch = {};
    if (catchAll) patternPatch.catchAll = true;
    if (mxProvider) patternPatch.mxProvider = mxProvider;
    if (Object.keys(patternPatch).length > 0) {
      await this.store.updateDomainPattern(request.domain, patternPatch);
    }
    if (catchAll) await this.store.downgradeCatchAll(request.domain);

    const refreshed = await this.store.getRequest(requestId);
    if (!refreshed) return;
    const views = await this.toViews(refreshed);
    const best = bestView(views);
    if (viewNeedsContact(best)) await this.store.markCompanyNeedsContact(request.domain);
    await this.store.updateRequest(requestId, {
      status: "completed",
      needsContact: viewNeedsContact(best),
      bestEmail: best?.email ?? null,
      bestTier: best?.tier ?? null,
      bestConfidence: best?.confidence ?? null,
    });
    await this.onVerified?.({ requestId, domain: request.domain, best });
  }

  // --- serialization --------------------------------------------------------

  private expiry(): Date {
    return new Date(this.now().getTime() + this.cacheDays * DAY_MS);
  }

  private bestStored(candidates: StoredCandidate[]): StoredCandidate | null {
    const visible = candidates.filter((c) => !c.suppressed);
    return visible[0] ?? null;
  }

  private async toViews(request: StoredRequest): Promise<GuessCandidateView[]> {
    const records = await this.store.getEmails(request.candidates.map((c) => c.email));
    const byEmail = new Map<string, FounderEmailRecord>(records.map((r) => [r.email, r]));
    return request.candidates.map((candidate) => {
      const record = byEmail.get(candidate.email);
      return {
        email: candidate.email,
        tier: candidate.tier,
        confidence: record?.confidence ?? candidate.confidence,
        flagged: candidate.flagged,
        pattern: candidate.pattern ?? null,
        source: candidate.source ?? null,
        suppressed: Boolean(candidate.suppressed),
        status: record?.status ?? "unknown",
        verifiedBy: record?.verifiedBy ?? null,
        verifiedAt: record?.verifiedAt?.toISOString() ?? null,
      };
    });
  }

  private async toResponse(request: StoredRequest, cached: boolean): Promise<GuessResponse> {
    const candidates = await this.toViews(request);
    const best = bestView(candidates);
    return {
      id: request.id,
      cached,
      firstName: request.firstName,
      lastName: request.lastName,
      domain: request.domain,
      status: request.status,
      needsContact: request.status === "suppressed" ? true : viewNeedsContact(best),
      best,
      candidates,
      createdAt: request.createdAt.toISOString(),
      expiresAt: request.expiresAt.toISOString(),
    };
  }
}

/** Exposed for tests that want to reason about rungs directly. */
export type { Candidate };
