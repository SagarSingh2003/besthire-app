/**
 * Salary presentation: postings store annual amounts, but candidates think in
 * LPM (lakhs per month) in India. 1 LPM = 1,00,000 / month = 12,00,000 / year.
 *
 * Values stay annual in the DB (so comp expectations compare correctly); this
 * helper only adds a derived `salaryLpm` for the API responses.
 */

export const RUPEES_PER_LPM = 1_200_000;

export interface SalaryLpm {
  min: number | null;
  max: number | null;
  label: string;
  currency: 'INR';
  period: 'MONTH';
  unit: 'LAKH';
}

export function toLpm(annual: number | null | undefined): number | null {
  if (annual == null || annual <= 0) return null;
  return Math.round((annual / RUPEES_PER_LPM) * 10) / 10;
}

export function fromLpm(lpm: number | null | undefined): number | null {
  if (lpm == null || lpm <= 0) return null;
  return Math.round(lpm * RUPEES_PER_LPM);
}

export function salaryLpm(job: {
  salaryMin: number | null;
  salaryMax: number | null;
}): SalaryLpm | null {
  const min = toLpm(job.salaryMin);
  const max = toLpm(job.salaryMax);
  if (min == null && max == null) return null;
  const label =
    min != null && max != null
      ? `₹${min}–${max} L/month`
      : min != null
        ? `₹${min} L/month`
        : `up to ₹${max} L/month`;
  return { min, max, label, currency: 'INR', period: 'MONTH', unit: 'LAKH' };
}

/** Adds the derived `salaryLpm` to any job-like object. */
export function withSalaryLpm<T extends { salaryMin: number | null; salaryMax: number | null }>(
  job: T,
): T & { salaryLpm: SalaryLpm | null } {
  return { ...job, salaryLpm: salaryLpm(job) };
}
