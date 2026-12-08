// Alerting: Slack webhook delivery plus 15-minute dedupe per host/kind.

export type AlertKind =
  | "rate_limited"
  | "job_exhausted"
  | "source_success_rate"
  | "smtp_port_blocked"
  | "llm_failing";

export interface Alert {
  kind: AlertKind;
  host?: string;
  error?: string;
  attempts?: number;
  detail?: string;
}

export interface AlertSender {
  send(alert: Alert): Promise<boolean>;
}

/** One line per alert; always includes host, error and attempt count when known. */
export function formatAlert(alert: Alert): string {
  const parts = [`[${alert.kind}]`];
  if (alert.host) parts.push(`host=${alert.host}`);
  if (alert.attempts !== undefined) parts.push(`attempts=${alert.attempts}`);
  if (alert.error) parts.push(`error=${alert.error}`);
  if (alert.detail) parts.push(alert.detail);
  return parts.join(" ");
}

export interface SlackAlerterOptions {
  webhookUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/** Posts alerts to a Slack incoming webhook. No-op (false) when unconfigured. */
export class SlackAlerter implements AlertSender {
  private readonly webhookUrl?: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: SlackAlerterOptions = {}) {
    this.webhookUrl = options.webhookUrl;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 10_000;
  }

  get enabled(): boolean {
    return Boolean(this.webhookUrl);
  }

  async send(alert: Alert): Promise<boolean> {
    if (!this.webhookUrl) return false;
    try {
      const response = await this.fetchImpl(this.webhookUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: formatAlert(alert) }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      return response.ok;
    } catch {
      return false;
    }
  }
}

export interface AlertManagerOptions {
  sender: AlertSender;
  dedupeWindowMs?: number;
  now?: () => number;
}

/**
 * Dedupes alerts so one host/kind incident pages Slack at most once per window
 * (15 minutes by default). Concurrent raises for the same key are collapsed.
 */
export class AlertManager {
  private readonly sender: AlertSender;
  private readonly dedupeWindowMs: number;
  private readonly now: () => number;
  private readonly lastSentAt = new Map<string, number>();
  private readonly inFlight = new Set<string>();

  constructor(options: AlertManagerOptions) {
    this.sender = options.sender;
    this.dedupeWindowMs = options.dedupeWindowMs ?? 15 * 60 * 1000;
    this.now = options.now ?? Date.now;
  }

  keyFor(alert: Alert): string {
    return `${alert.kind}:${alert.host ?? "global"}`;
  }

  /** Returns true when the alert was actually sent. */
  async raise(alert: Alert): Promise<boolean> {
    const key = this.keyFor(alert);
    const current = this.now();
    const last = this.lastSentAt.get(key);
    if (last !== undefined && current - last < this.dedupeWindowMs) return false;
    if (this.inFlight.has(key)) return false;

    this.inFlight.add(key);
    try {
      const sent = await this.sender.send(alert);
      if (sent) this.lastSentAt.set(key, current);
      return sent;
    } finally {
      this.inFlight.delete(key);
    }
  }
}

export interface HostRateLimitMonitorOptions {
  /** Consecutive 429/503 responses before alerting. */
  threshold: number;
  onAlert: (info: { host: string; status: number; consecutive: number }) => void | Promise<void>;
}

/** Counts consecutive rate-limit responses per host; resets on success. */
export class HostRateLimitMonitor {
  private readonly counts = new Map<string, number>();

  constructor(private readonly options: HostRateLimitMonitorOptions) {}

  record(host: string, status: number): void {
    const consecutive = (this.counts.get(host) ?? 0) + 1;
    this.counts.set(host, consecutive);
    if (consecutive === this.options.threshold) {
      void this.options.onAlert({ host, status, consecutive });
    }
  }

  reset(host: string): void {
    this.counts.delete(host);
  }

  countFor(host: string): number {
    return this.counts.get(host) ?? 0;
  }
}
