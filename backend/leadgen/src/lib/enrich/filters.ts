// Company-level filters applied before any email lookup. They only skip when
// the evidence is clear; thin clues keep the company.

import type { SkipReason } from "../stage6/store.js";

export interface FilterVerdict {
  skip: true;
  reason: SkipReason;
  detail: string;
}

export interface FilterInput {
  text: string;
  round?: string | null;
  founderCount?: number;
}

const PUBLIC_MARKERS =
  /\b(?:nasdaq|nyse|otc)\s*[:\-]?\s*[A-Z]{1,5}\b|\b(publicly traded|stock exchange listing|initial public offering)\b/i;

const EMPLOYEE_COUNT = /\b(\d[\d,]*)\+?\s*(?:employees|people|team members|staff)\b/i;

/** Public, Series C or later, or clearly hundreds of employees. */
export function detectTooLarge(input: FilterInput): FilterVerdict | null {
  const publicMatch = input.text.match(PUBLIC_MARKERS) ?? (input.round ?? "").match(/\b(ipo|public)\b/i);
  if (publicMatch) {
    return { skip: true, reason: "too_large", detail: `public company (${publicMatch[0]})` };
  }

  const seriesText = `${input.round ?? ""} ${input.text}`;
  const series = seriesText.match(/\bseries\s+([a-z])\b/i);
  const letter = series?.[1]?.toLowerCase();
  if (letter && letter >= "c" && letter <= "z") {
    return { skip: true, reason: "too_large", detail: `late stage (Series ${letter.toUpperCase()})` };
  }

  const employees = input.text.match(EMPLOYEE_COUNT);
  if (employees) {
    const value = Number((employees[1] ?? "").replace(/,/g, ""));
    if (Number.isFinite(value) && value >= 200) {
      return { skip: true, reason: "too_large", detail: `${value} employees` };
    }
  }
  if (/\bhundreds of employees\b/i.test(input.text)) {
    return { skip: true, reason: "too_large", detail: "hundreds of employees" };
  }
  return null;
}

const NON_SOFTWARE =
  /\b(agency|consultancy|recruitment|staffing|manufactur\w*|construction|law firm|accounting firm|restaurant|hotel|real estate|retail store|logistics company)\b/i;

const SOFTWARE_SIGNAL =
  /\b(saas|software|platform|app|api|sdk|developers?|cloud|artificial intelligence|\bai\b|machine learning|data|product|engineering)\b/i;

/** Only when it clearly sells no software and no software signal exists. */
export function detectNotSoftware(text: string): FilterVerdict | null {
  const nonSoftware = text.match(NON_SOFTWARE);
  if (nonSoftware && !SOFTWARE_SIGNAL.test(text)) {
    return { skip: true, reason: "not_software", detail: `no software signal (${nonSoftware[0]})` };
  }
  return null;
}

export function evaluateCompanyFilters(input: FilterInput): FilterVerdict[] {
  return [detectTooLarge(input), detectNotSoftware(input.text)].filter(
    (verdict): verdict is FilterVerdict => verdict !== null,
  );
}
