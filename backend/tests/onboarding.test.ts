import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { deriveProofType, deriveProofSkills } from "../src/lib/proofs";
import {
  buildCalibrationTests,
  derivePreferences,
  calibrationBonus,
  type CalibrationAnswer,
} from "../src/lib/calibration";

describe("proof derivation (type + skills come from url/description)", () => {
  it("derives type from the URL host", () => {
    assert.equal(deriveProofType("https://github.com/me/api"), "GITHUB_REPO");
    assert.equal(deriveProofType("https://www.behance.net/me"), "PORTFOLIO");
    assert.equal(deriveProofType("https://my-portfolio.dev/work"), "PROJECT");
    assert.equal(deriveProofType("https://coursera.org/cert/abc"), "CERT");
  });

  it("derives skills from description + url tokens", () => {
    const skills = deriveProofSkills(
      "https://github.com/me/payments",
      "Built a Node.js API with PostgreSQL and React dashboards",
    );
    assert.ok(skills.includes("Node.js"));
    assert.ok(skills.includes("PostgreSQL"));
    assert.ok(skills.includes("React"));
  });

  it("does not match short aliases inside unrelated words", () => {
    const skills = deriveProofSkills("https://example.com", "I went to the store to buy mangoes");
    assert.ok(!skills.includes("Go"));
  });
});

describe("calibration tests", () => {
  const profile = { compMin: 1_000_000, compMax: 2_000_000, skills: ["Node.js"] };

  it("builds exactly 3 tests with 2 options each and dynamic comp numbers", () => {
    const tests = buildCalibrationTests(profile);
    assert.equal(tests.length, 3);
    for (const t of tests) assert.equal(t.options.length, 2);
    const comp = tests.find((t) => t.key === "COMP_VS_SECURITY")!;
    assert.ok(comp.options[0].label.includes("10,00,000"));
    assert.ok(comp.options[1].label.includes("20,00,000"));
  });

  it("falls back to sane defaults when the profile has no comp range", () => {
    const tests = buildCalibrationTests({});
    assert.equal(tests.length, 3);
    assert.ok(tests.find((t) => t.key === "COMP_VS_SECURITY")!.options[1].label.includes("₹"));
  });
});

describe("calibration preference derivation", () => {
  const derive = (answers: [CalibrationAnswer["testKey"], string][]) =>
    derivePreferences(answers.map(([testKey, choice]) => ({ testKey, choice })));

  it("MNC + MNC-low-comp = stability first (consistent)", () => {
    const p = derive([
      ["COMPANY_SIZE", "MNC"],
      ["COMP_VS_SECURITY", "MNC_LOW_COMP"],
    ]);
    assert.equal(p.companySizePreference, "MNC");
    assert.equal(p.valuesSecurityOverComp, true);
    assert.equal(p.compPriority, "LOW");
    assert.equal(p.strength, 90);
  });

  it("MNC at equal pay but startup when it pays more = comp-sensitive tradeoff", () => {
    const p = derive([
      ["COMPANY_SIZE", "MNC"],
      ["COMP_VS_SECURITY", "STARTUP_HIGH_COMP"],
    ]);
    assert.equal(p.companySizePreference, "MNC");
    assert.equal(p.compPriority, "HIGH");
    assert.equal(p.strength, 65);
    assert.ok(p.signals.some((s) => s.includes("Comp can outweigh")));
  });

  it("startup + startup-high-comp = consistent startup/pay preference", () => {
    const p = derive([
      ["COMPANY_SIZE", "STARTUP"],
      ["COMP_VS_SECURITY", "STARTUP_HIGH_COMP"],
    ]);
    assert.equal(p.companySizePreference, "STARTUP");
    assert.equal(p.strength, 90);
  });

  it("startup at equal pay but MNC at lower comp = mixed signals, low strength", () => {
    const p = derive([
      ["COMPANY_SIZE", "STARTUP"],
      ["COMP_VS_SECURITY", "MNC_LOW_COMP"],
    ]);
    assert.equal(p.strength, 30);
  });

  it("proof choice feeds willingToBuildProof", () => {
    assert.equal(derive([["PROOF_PREFERENCE", "PROOF_REQUIRED"]]).willingToBuildProof, true);
    assert.equal(derive([["PROOF_PREFERENCE", "NO_PROOF"]]).willingToBuildProof, false);
  });

  it("feed calibration bonus is small and capped at 5", () => {
    const p = derive([
      ["COMPANY_SIZE", "MNC"],
      ["COMP_VS_SECURITY", "STARTUP_HIGH_COMP"],
    ]);
    const bonus = calibrationBonus({ companySize: "MNC", salaryMax: 2_000_000 }, p, 1_500_000);
    assert.ok(bonus <= 5 && bonus >= 4);
    const noMatch = calibrationBonus({ companySize: "STARTUP", salaryMax: null }, derive([]), 1_500_000);
    assert.equal(noMatch, 0);
  });
});
