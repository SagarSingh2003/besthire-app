// robots.txt parsing + a TTL cache. Fetching is injected so this module stays
// network-free and testable.

export interface RobotsRules {
  allow: string[];
  disallow: string[];
  crawlDelayMs?: number;
}

export interface RobotsCacheOptions {
  /** Fetches robots.txt; resolve null on failure (treated as allow-all). */
  fetchText: (url: string) => Promise<{ status: number; text: string } | null>;
  userAgentToken: string;
  ttlMs?: number;
  now?: () => number;
}

interface RobotsGroup {
  agents: string[];
  rules: RobotsRules;
}

/** Parses robots.txt and returns the rules for our user agent (or *). */
export function parseRobotsTxt(text: string, userAgentToken: string): RobotsRules {
  const groups: RobotsGroup[] = [];
  let current: RobotsGroup | null = null;
  let lastWasRule = false;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const field = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();

    if (field === "user-agent") {
      if (!current || lastWasRule) {
        current = { agents: [], rules: { allow: [], disallow: [] } };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasRule = false;
    } else if (field === "allow" || field === "disallow") {
      if (!current) continue;
      if (value) current.rules[field].push(value);
      lastWasRule = true;
    } else if (field === "crawl-delay") {
      if (!current) continue;
      const seconds = Number(value);
      if (Number.isFinite(seconds) && seconds > 0) current.rules.crawlDelayMs = seconds * 1000;
      lastWasRule = true;
    }
  }

  const token = userAgentToken.toLowerCase();
  const matching = groups.filter((g) =>
    g.agents.some((agent) => agent === "*" || token.includes(agent) || agent.includes(token)),
  );
  const specific = matching.filter((g) => g.agents.some((agent) => agent !== "*"));
  const chosen = specific.length > 0 ? specific : matching;

  const merged: RobotsRules = { allow: [], disallow: [] };
  for (const group of chosen) {
    merged.allow.push(...group.rules.allow);
    merged.disallow.push(...group.rules.disallow);
    if (group.rules.crawlDelayMs !== undefined) merged.crawlDelayMs = group.rules.crawlDelayMs;
  }
  return merged;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** robots patterns support `*` wildcards and a trailing `$` anchor. */
function ruleMatches(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith("$");
  const body = anchored ? pattern.slice(0, -1) : pattern;
  const regex = new RegExp(
    `^${body
      .split("*")
      .map((part) => escapeRegex(part))
      .join(".*")}${anchored ? "$" : ""}`,
  );
  return regex.test(path);
}

/** Longest matching rule wins; allow wins ties. No rule = allowed. */
export function isPathAllowed(rules: RobotsRules | null | undefined, path: string): boolean {
  if (!rules) return true;
  const all = [
    ...rules.allow.map((pattern) => ({ pattern, allow: true })),
    ...rules.disallow.map((pattern) => ({ pattern, allow: false })),
  ];
  let bestLength = -1;
  let bestAllow = true;
  for (const { pattern, allow } of all) {
    if (!ruleMatches(pattern, path)) continue;
    if (pattern.length > bestLength || (pattern.length === bestLength && allow)) {
      bestLength = pattern.length;
      bestAllow = allow;
    }
  }
  return bestLength === -1 ? true : bestAllow;
}

export class RobotsCache {
  private readonly cache = new Map<string, { rules: RobotsRules | null; expiresAt: number }>();
  private readonly ttlMs: number;
  private readonly now: () => number;

  constructor(private readonly options: RobotsCacheOptions) {
    this.ttlMs = options.ttlMs ?? 3_600_000;
    this.now = options.now ?? Date.now;
  }

  async rulesFor(origin: string): Promise<RobotsRules | null> {
    const cached = this.cache.get(origin);
    if (cached && cached.expiresAt > this.now()) return cached.rules;

    let rules: RobotsRules | null = null;
    try {
      const response = await this.options.fetchText(`${origin}/robots.txt`);
      if (response && response.status >= 200 && response.status < 300) {
        rules = parseRobotsTxt(response.text, this.options.userAgentToken);
      }
    } catch {
      rules = null; // unreachable robots.txt: treat as allow-all
    }
    this.cache.set(origin, { rules, expiresAt: this.now() + this.ttlMs });
    return rules;
  }

  async isAllowed(url: string): Promise<boolean> {
    const parsed = new URL(url);
    const rules = await this.rulesFor(parsed.origin);
    return isPathAllowed(rules, `${parsed.pathname}${parsed.search}`);
  }
}
