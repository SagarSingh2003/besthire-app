/**
 * Salary units in the UI. The backend stores annual amounts and also returns a
 * derived `salaryLpm` label for postings; these helpers convert a candidate's
 * LPM expectation to/from the stored annual value.
 *
 * 1 LPM (lakh per month) = 1,00,000 / month = 12,00,000 / year.
 */

export const RUPEES_PER_LPM = 1_200_000;

export function toLpm(annual: number | null | undefined): number | null {
  if (annual == null || annual <= 0) return null;
  return Math.round((annual / RUPEES_PER_LPM) * 10) / 10;
}

export function fromLpm(lpm: number | null | undefined): number | null {
  if (lpm == null || lpm <= 0) return null;
  return Math.round(lpm * RUPEES_PER_LPM);
}
