/**
 * Calibration tests: 3 two-option scenarios, exactly one pick each (no skip).
 * Wording is fixed per test so results are comparable across candidates; only
 * the compensation numbers are dynamic (derived from the candidate's range).
 *
 * Interpretation (product rules, no LLM):
 *   (a) proof-required vs no-proof  -> willingness to build proof
 *   (b) startup vs MNC (same pay)   -> pure company-size preference
 *   (c) MNC + lower comp vs startup + higher comp -> security vs comp tradeoff
 * (b) and (c) are read together: e.g. b=MNC + c=MNC-low = strong stability;
 * b=MNC + c=startup-high = comp outweighs size preference.
 */

export type CalibrationTestKey = "PROOF_PREFERENCE" | "COMPANY_SIZE" | "COMP_VS_SECURITY";

export interface CalibrationOptionMeta {
  proofRequired?: boolean;
  companySize?: "STARTUP" | "MNC";
  comp?: number;
}

export interface CalibrationOption {
  id: string;
  label: string;
  detail: string;
  meta: CalibrationOptionMeta;
}

export interface CalibrationTest {
  key: CalibrationTestKey;
  question: string;
  hint: string;
  options: [CalibrationOption, CalibrationOption];
}

export interface CalibrationProfile {
  compMin?: number | null;
  compMax?: number | null;
  skills?: string[];
}

const inr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;

function compRange(profile: CalibrationProfile): { low: number; high: number } {
  const low = profile.compMin ?? 1_500_000;
  const high = Math.max(profile.compMax ?? Math.round(low * 1.3), Math.round(low * 1.2));
  return { low, high };
}

export function buildCalibrationTests(profile: CalibrationProfile): CalibrationTest[] {
  const { low, high } = compRange(profile);

  return [
    {
      key: "PROOF_PREFERENCE",
      question: "Same role, same pay. Which company would you rather apply to?",
      hint: "Proof of work = a small linkable project (≈45 min) that shows you can actually do the job.",
      options: [
        {
          id: "PROOF_REQUIRED",
          label: "Asks for a small proof of work",
          detail: "You build something short and show it before applying.",
          meta: { proofRequired: true },
        },
        {
          id: "NO_PROOF",
          label: "Hires on resume + interviews only",
          detail: "No extra work before the application goes in.",
          meta: { proofRequired: false },
        },
      ],
    },
    {
      key: "COMPANY_SIZE",
      question: "Same role, same pay. Which one?",
      hint: "Only the company size changes here.",
      options: [
        {
          id: "STARTUP",
          label: "40-person startup",
          detail: "Broad ownership, fast decisions, less structure.",
          meta: { companySize: "STARTUP", comp: low },
        },
        {
          id: "MNC",
          label: "5,000-person MNC",
          detail: "Clear levels, structured process, more stability.",
          meta: { companySize: "MNC", comp: low },
        },
      ],
    },
    {
      key: "COMP_VS_SECURITY",
      question: "Same role. Which offer would you take?",
      hint: "One option trades pay for stability, the other trades stability for pay.",
      options: [
        {
          id: "MNC_LOW_COMP",
          label: `Established MNC · ${inr(low)}`,
          detail: "Lower pay, but stable and structured.",
          meta: { companySize: "MNC", comp: low },
        },
        {
          id: "STARTUP_HIGH_COMP",
          label: `Early-stage startup · ${inr(high)}`,
          detail: `Higher pay (${inr(high - low)} more), more ownership, more risk.`,
          meta: { companySize: "STARTUP", comp: high },
        },
      ],
    },
  ];
}

export interface PreferenceVector {
  willingToBuildProof: boolean | null;
  prefersStartup: boolean | null;
  valuesSecurityOverComp: boolean | null;
  companySizePreference: "STARTUP" | "MNC" | null;
  compPriority: "HIGH" | "LOW" | null;
  strength: number; // 0-100, how consistent the answers are
  signals: string[];
}

export interface CalibrationAnswer {
  testKey: CalibrationTestKey;
  choice: string;
}

export function derivePreferences(answers: CalibrationAnswer[]): PreferenceVector {
  const byKey = new Map(answers.map((a) => [a.testKey, a.choice]));
  const proof = byKey.get("PROOF_PREFERENCE");
  const size = byKey.get("COMPANY_SIZE");
  const comp = byKey.get("COMP_VS_SECURITY");

  const willingToBuildProof = proof === "PROOF_REQUIRED" ? true : proof === "NO_PROOF" ? false : null;
  const prefersStartup = size === "STARTUP" ? true : size === "MNC" ? false : null;
  const valuesSecurityOverComp =
    comp === "MNC_LOW_COMP" ? true : comp === "STARTUP_HIGH_COMP" ? false : null;

  const signals: string[] = [];
  if (willingToBuildProof === true) signals.push("Willing to build proof of work");
  if (willingToBuildProof === false) signals.push("Prefers a direct application process");
  if (prefersStartup === true) signals.push("Prefers startup environment");
  if (prefersStartup === false) signals.push("Prefers large-company environment");
  if (valuesSecurityOverComp === true) signals.push("Values stability over higher pay");
  if (valuesSecurityOverComp === false) signals.push("Values pay/upside over stability");

  let companySizePreference: "STARTUP" | "MNC" | null =
    prefersStartup === true ? "STARTUP" : prefersStartup === false ? "MNC" : null;
  let compPriority: "HIGH" | "LOW" | null =
    valuesSecurityOverComp === true ? "LOW" : valuesSecurityOverComp === false ? "HIGH" : null;

  let strength = 40; // baseline when only some tests are answered
  if (size && comp) {
    if (prefersStartup === true && valuesSecurityOverComp === false) {
      strength = 90; // startup + higher comp: consistent
      signals.push("Consistent: startup preference and pay-sensitive");
    } else if (prefersStartup === false && valuesSecurityOverComp === true) {
      strength = 90; // MNC + lower comp: consistent stability
      signals.push("Consistent: stability-first");
    } else if (prefersStartup === false && valuesSecurityOverComp === false) {
      // Says MNC at equal pay, but picks startup when it pays more: comp can outweigh size.
      strength = 65;
      companySizePreference = "MNC";
      signals.push("Comp can outweigh company-size preference");
    } else {
      // startup at equal pay, but picks MNC at lower comp: contradictory on comp.
      strength = 30;
      signals.push("Mixed signals: prefer more data");
    }
  }
  if (proof) strength += 5;
  strength = Math.min(100, strength);

  return {
    willingToBuildProof,
    prefersStartup,
    valuesSecurityOverComp,
    companySizePreference,
    compPriority,
    strength,
    signals,
  };
}

/** Small feed nudge from calibration (capped at 5 so it never becomes a filter bubble). */
export function calibrationBonus(
  job: { companySize?: string | null; salaryMax?: number | null },
  prefs: PreferenceVector,
  compMin?: number | null,
): number {
  let bonus = 0;
  if (prefs.companySizePreference && job.companySize === prefs.companySizePreference) bonus += 4;
  if (prefs.compPriority === "HIGH" && compMin != null && (job.salaryMax ?? 0) >= compMin) bonus += 1;
  return Math.min(5, bonus);
}
