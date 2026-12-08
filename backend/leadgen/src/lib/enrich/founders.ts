// Founder extraction + code-side verification. The LLM proposes; the code
// decides: name AND evidence snippet must literally appear in the fetched text,
// and only founder/co-founder titles count (a CEO/CTO only when the text also
// calls them a founder).

import type { FoundersLlmExtraction } from "../extract/llm.js";

export interface FounderCandidate {
  name: string;
  title: string | null;
  evidence: string;
  source: "site" | "article" | "search";
  /** Page the evidence was read from (search results, article, team page). */
  evidenceUrl?: string;
}

const FOUNDER_TITLE = /\b(founder|co-?founder|ceo|cto)\b/i;
const EXEC_TITLE = /\b(ceo|cto)\b/i;
// A CEO/CTO counts only when the text also calls them a founder
// ("co-founder and CEO", "founded by Jane Doe").
const FOUNDER_EVIDENCE = /\bfound(?:er|ed)\b/i;
const DISALLOWED_TITLE = /\b(advisor|advises|board|investor|mentor|partner|consultant)\b/i;

/** Words that show up in navigation/UI text and are not people. */
const NOT_A_PERSON = new Set([
  "media",
  "editor",
  "register",
  "now",
  "most",
  "popular",
  "sign",
  "waitlist",
  "news",
  "read",
  "more",
  "founder",
  "ceo",
  "cto",
  "startup",
  "former",
  "vibe",
  "coding",
  "shuts",
  "down",
  "series",
  "seed",
  "round",
  "funding",
  "pvt",
  "ltd",
  "llp",
  "inc",
  "llc",
  "corp",
]);

/** A plausible human name: 2-3 capitalized words, no UI/title words. */
export function looksLikePersonName(name: string): boolean {
  const parts = name.trim().split(/\s+/);
  if (parts.length < 2 || parts.length > 3) return false;
  return parts.every(
    (part) =>
      /^[A-Z][a-z]+(?:[-'][A-Z][a-z]+)?$/.test(part) && !NOT_A_PERSON.has(part.toLowerCase()),
  );
}

export const normalizeForMatch = (text: string): string =>
  text.toLowerCase().replace(/\s+/g, " ").trim();

/** "Jane Mary Doe" -> { firstName: "Jane Mary", lastName: "Doe" }. */
export function splitFounderName(name: string): { firstName: string; lastName: string } {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0];
  if (!first) return { firstName: "", lastName: "" };
  if (parts.length === 1) return { firstName: first, lastName: "" };
  return { firstName: parts.slice(0, -1).join(" "), lastName: parts[parts.length - 1] ?? "" };
}

/** Drops people the page does not actually support, or who are not founders. */
export function verifyFounders(
  extracted: FoundersLlmExtraction["founders"],
  pageText: string,
): FounderCandidate[] {
  const haystack = normalizeForMatch(pageText);
  const kept: FounderCandidate[] = [];

  for (const entry of extracted) {
    const title = entry.title ?? "";
    if (!FOUNDER_TITLE.test(title) || DISALLOWED_TITLE.test(title)) continue;
    if (!/founder/i.test(title) && !(EXEC_TITLE.test(title) && FOUNDER_EVIDENCE.test(entry.evidence_snippet))) {
      continue;
    }
    if (!looksLikePersonName(entry.name)) continue;

    const name = normalizeForMatch(entry.name);
    const snippet = normalizeForMatch(entry.evidence_snippet);
    if (!name || !haystack.includes(name)) continue;
    if (!snippet || !haystack.includes(snippet)) continue;
    if (kept.some((candidate) => normalizeForMatch(candidate.name) === name)) continue;

    kept.push({
      name: entry.name.trim(),
      title: entry.title,
      evidence: entry.evidence_snippet,
      source: "site",
    });
  }
  return kept;
}

const NAME_WORD = "[A-Z][a-z]+";
const NAME = `(${NAME_WORD}(?: ${NAME_WORD}){1,2})`;
const TITLE = "(?:co-?[Ff]ounders?|[Ff]ounders?|CEO|CTO)";
const NAME_THEN_TITLE = new RegExp(`${NAME}\\s*(?:,|is|the|, the)?\\s*${TITLE}\\b`, "g");
const TITLE_THEN_NAME = new RegExp(`\\b${TITLE}\\s+(?:of\\s+)?${NAME}`, "g");
// "Founders Jane Doe and John Roe said" - the list must end at a clause boundary.
const FOUNDERS_LIST =
  /\b[Ff]ounders?\s+([A-Z][a-z]+(?: [A-Z][a-z]+)?(?:(?:,| and | & )[A-Z][a-z]+(?: [A-Z][a-z]+)?)*)\s*(?=,|\.|\s*(?:said|says|told|tells|added|adds)\b)/g;

/**
 * Article fallback when the site names no founders. Only tight "Name, co-founder"
 * / "CEO Name" phrasings count, the result must look like a person, and - when
 * the company is known - the sentence must actually be about that company
 * (otherwise another company's CEO mentioned in the article slips through).
 */
export function foundersFromArticle(
  articleText: string,
  companyName?: string,
): FounderCandidate[] {
  const found: FounderCandidate[] = [];
  const sentences = articleText.split(/(?<=[.!?])\s+/);
  const companyToken = companyName
    ? companyName
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]+/g, " ")
        .trim()
        .split(" ")
        .filter((token) => token.length >= 3)
        .sort((a, b) => b.length - a.length)[0]
    : undefined;

  const push = (name: string, title: string, evidence: string) => {
    const clean = name.trim();
    if (!looksLikePersonName(clean)) return;
    if (
      companyToken &&
      !evidence.toLowerCase().includes(companyToken)
    ) {
      return;
    }
    if (found.some((f) => normalizeForMatch(f.name) === normalizeForMatch(clean))) return;
    found.push({ name: clean, title, evidence: evidence.slice(0, 300), source: "article" });
  };

  const scan = (pattern: RegExp) => {
    for (const match of articleText.matchAll(pattern)) {
      const name = match[1] ?? "";
      const sentence = sentences.find((s) => s.includes(name)) ?? name;
      const title = sentence.match(new RegExp(TITLE, "i"))?.[0] ?? "founder";
      push(name, title, sentence.trim());
    }
  };
  scan(NAME_THEN_TITLE);
  scan(TITLE_THEN_NAME);

  for (const match of articleText.matchAll(FOUNDERS_LIST)) {
    for (const name of (match[1] ?? "").split(/,| and | & /)) {
      const sentence = sentences.find((s) => s.includes(name.trim())) ?? name.trim();
      push(name.trim(), "founder", sentence.trim());
    }
  }
  return found;
}
