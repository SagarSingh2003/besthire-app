import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  coreScore,
  proofBonus,
  priorityScore,
  affinityBonus,
  computeMissing,
  computePrefilled,
  unsatisfiedProofRequirements,
  explainFit,
  fitLevel,
  experienceInRange,
} from "../src/lib/scoring";

const perfectCandidate = {
  skills: ["Node.js", "PostgreSQL", "TypeScript"],
  preferredWorkModes: ["REMOTE"],
  location: "Bengaluru",
  compMin: 1_800_000,
  compMax: 2_500_000,
};

const remoteBackendJob = {
  skills: ["Node.js", "PostgreSQL"],
  niceToHaveSkills: [] as string[],
  workMode: "REMOTE",
  location: null,
  salaryMin: 2_000_000,
  salaryMax: 3_000_000,
};

describe("coreScore", () => {
  it("scores a perfect match at 100", () => {
    assert.equal(coreScore(perfectCandidate, remoteBackendJob), 100);
  });

  it("halves the required-skill component when half are missing", () => {
    const score = coreScore({ ...perfectCandidate, skills: ["Node.js"] }, remoteBackendJob);
    assert.equal(score, 75); // 25/50 skills + 10 nice + 20 mode/location + 20 comp
  });

  it("penalizes a stated work-mode preference that the job does not offer", () => {
    const score = coreScore(perfectCandidate, { ...remoteBackendJob, workMode: "ONSITE", location: "Mumbai" });
    assert.equal(score, 80); // 50 + 10 + 0 mode + 0 location + 20 comp
  });

  it("decays comp score when the candidate floor is above the job ceiling", () => {
    const score = coreScore({ ...perfectCandidate, compMin: 3_300_000 }, remoteBackendJob);
    assert.equal(score, 90); // 50 + 10 + 20 + 10 (gap ratio 0.1 -> 20 - 10)
  });

  it("is case-insensitive on skills", () => {
    const score = coreScore({ ...perfectCandidate, skills: ["node.js", "postgresql"] }, remoteBackendJob);
    assert.equal(score, 100);
  });
});

describe("experienceInRange (used by the feed filter)", () => {
  it("passes when the candidate has no stated experience", () => {
    assert.equal(experienceInRange(null, 2, 5), true);
    assert.equal(experienceInRange(undefined, 2, 5), true);
  });

  it("passes when the job has no stated range", () => {
    assert.equal(experienceInRange(3, null, null), true);
  });

  it("keeps in-range candidates including float years at the boundaries", () => {
    assert.equal(experienceInRange(2, 2, 5), true);
    assert.equal(experienceInRange(2.5, 2, 5), true);
    assert.equal(experienceInRange(5, 2, 5), true);
  });

  it("rejects candidates outside the range", () => {
    assert.equal(experienceInRange(1.5, 2, 5), false);
    assert.equal(experienceInRange(5.5, 2, 5), false);
  });

  it("treats a one-sided range as open on the other side", () => {
    assert.equal(experienceInRange(9, 3, null), true);
    assert.equal(experienceInRange(1, 3, null), false);
    assert.equal(experienceInRange(1, null, 3), true);
    assert.equal(experienceInRange(4, null, 3), false);
  });
});

describe("proof bonus + priority (proof boosts, never leapfrogs a perfect fit)", () => {
  it("gives +15 for relevant proof, +5 for generic, 0 for none", () => {
    assert.equal(proofBonus(remoteBackendJob, [{ skills: ["Node.js"] }]), 15);
    assert.equal(proofBonus(remoteBackendJob, [{ skills: ["Cooking"] }]), 5);
    assert.equal(proofBonus(remoteBackendJob, []), 0);
  });

  it("perfect core (95, no proof) stays above a partial core with proof (60 + 15)", () => {
    assert.ok(priorityScore(95, 0) > priorityScore(60, 15));
  });

  it("strong core with relevant proof tops the list and caps at 100", () => {
    assert.equal(priorityScore(85, 15), 100);
    assert.equal(priorityScore(95, 15), 100);
  });
});

describe("affinity bonus (onboarding choice calibration)", () => {
  it("is 0 with no positive signals and capped at 10", () => {
    assert.equal(affinityBonus(remoteBackendJob, []), 0);
    const bonus = affinityBonus(remoteBackendJob, [remoteBackendJob]);
    assert.ok(bonus <= 10 && bonus > 0);
  });

  it("rewards similarity to already-chosen jobs", () => {
    const similar = affinityBonus(remoteBackendJob, [{ ...remoteBackendJob, location: "Pune" }]);
    const dissimilar = affinityBonus(remoteBackendJob, [
      { skills: ["Illustrator"], niceToHaveSkills: [], workMode: "ONSITE", location: "Delhi", salaryMin: null, salaryMax: null },
    ]);
    assert.ok(similar > dissimilar);
  });
});

describe("one-click apply prefill", () => {
  const profile = {
    skills: ["Node.js"],
    compMin: 2_000_000,
    links: { githubUrl: "https://github.com/example" },
  };
  const requirements = {
    requiredFields: ["skills", "salaryExpectation", "noticePeriod"],
    customQuestions: [
      { key: "whyThisRole", label: "Why this role?", type: "TEXT" as const, required: true },
      { key: "earliestStart", label: "Earliest start?", type: "TEXT" as const, required: false },
    ],
  };

  it("only prompts for fields absent from the profile", () => {
    const missing = computeMissing(profile, requirements);
    const fields = missing.map((m) => m.field);
    assert.ok(fields.includes("noticePeriod"));
    assert.ok(fields.includes("whyThisRole"));
    assert.ok(!fields.includes("skills")); // already on profile -> prefilled silently
    assert.ok(!fields.includes("salaryExpectation")); // aliased to compMin
    assert.ok(!fields.includes("earliestStart")); // optional -> never prompted
  });

  it("answers supplied at apply time satisfy missing fields", () => {
    const missing = computeMissing(profile, requirements, { noticePeriod: "2 weeks", whyThisRole: "I built X" });
    assert.deepEqual(missing, []);
  });

  it("prefilled values come from the stored profile", () => {
    const prefilled = computePrefilled(profile, requirements);
    assert.deepEqual(prefilled.skills, ["Node.js"]);
    assert.equal(prefilled.salaryExpectation, 2_000_000);
    assert.equal(prefilled.noticePeriod, undefined);
  });
});

describe("proof requirements", () => {
  it("flags required proof requirements not covered by selected proofs", () => {
    const reqs = [
      { skill: "Node.js", description: "API built in Node", required: true },
      { skill: "PostgreSQL", required: false },
    ];
    assert.equal(unsatisfiedProofRequirements(reqs, [{ skills: ["Node.js"] }]).length, 0);
    assert.equal(unsatisfiedProofRequirements(reqs, [{ skills: ["React"] }]).length, 1);
    assert.equal(unsatisfiedProofRequirements(reqs, []).length, 1);
  });
});

describe("fit explanation (strong / medium / low + why)", () => {
  it("labels a perfect match STRONG and lists all required skills as matched", () => {
    const fit = explainFit(perfectCandidate, remoteBackendJob);
    assert.equal(fit.level, "STRONG");
    assert.deepEqual(fit.matchedSkills.sort(), ["Node.js", "PostgreSQL"]);
    assert.deepEqual(fit.missingSkills, []);
    assert.ok(fit.reasons.some((r) => r.includes("required skills")));
  });

  it("lists missing required skills and lowers the level", () => {
    const fit = explainFit({ ...perfectCandidate, skills: ["Node.js"] }, remoteBackendJob);
    assert.equal(fit.level, "MEDIUM");
    assert.deepEqual(fit.missingSkills, ["PostgreSQL"]);
    assert.ok(fit.gaps.some((g) => g.includes("Missing required skills: PostgreSQL")));
  });

  it("explains a work-mode mismatch", () => {
    const fit = explainFit(perfectCandidate, { ...remoteBackendJob, workMode: "ONSITE", location: "Mumbai" });
    assert.ok(fit.gaps.some((g) => g.includes("this role is ONSITE")));
  });

  it("explains a compensation gap", () => {
    const fit = explainFit({ ...perfectCandidate, compMin: 4_000_000 }, remoteBackendJob);
    assert.ok(fit.gaps.some((g) => g.includes("below your minimum")));
  });

  it("handles jobs with no required skills", () => {
    const fit = explainFit(perfectCandidate, { ...remoteBackendJob, skills: [] });
    assert.ok(fit.reasons.includes("No specific skills required"));
    assert.equal(fit.missingSkills.length, 0);
  });

  it("thresholds map to STRONG >= 80, MEDIUM >= 40, else LOW", () => {
    assert.equal(fitLevel(100), "STRONG");
    assert.equal(fitLevel(80), "STRONG");
    assert.equal(fitLevel(79), "MEDIUM");
    assert.equal(fitLevel(52), "MEDIUM");
    assert.equal(fitLevel(40), "MEDIUM");
    assert.equal(fitLevel(39), "LOW");
  });
});
