/**
 * Placement-fee helpers. Kept pure so the fee rules are unit-testable.
 *
 * The business model is a success fee: the company pays a percentage of the
 * annual salary, but only for hires that really went through BestHire. The
 * salary is declared by the company at hire time, so we cross-check it against
 * the two numbers we already have (posted range + candidate expectation) and
 * flag anything suspicious for admin review before an invoice is issued.
 */

export interface SalaryCheckJob {
  salaryMin?: number | null;
  salaryMax?: number | null;
}

/** Returns a human-readable warning, or null when the salary looks consistent. */
export function salaryCheck(
  annualSalary: number,
  job: SalaryCheckJob,
  candidateExpectation?: number | null,
): string | null {
  const notes: string[] = [];
  if (job.salaryMin != null && annualSalary < job.salaryMin) {
    notes.push(`below posted range (min ${job.salaryMin})`);
  }
  if (job.salaryMax != null && annualSalary > job.salaryMax * 1.5) {
    notes.push(`far above posted range (max ${job.salaryMax})`);
  }
  if (candidateExpectation != null && annualSalary < candidateExpectation * 0.8) {
    notes.push(`below candidate expectation (${candidateExpectation})`);
  }
  return notes.length > 0 ? notes.join("; ") : null;
}

/** round(salary * percent / 100), never negative. */
export function placementFee(annualSalary: number, feePercent: number): number {
  return Math.max(0, Math.round((annualSalary * feePercent) / 100));
}
