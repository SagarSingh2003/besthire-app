import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { placementFee, salaryCheck } from "../src/lib/fees";

describe("placementFee (the 10% success fee)", () => {
  it("takes the configured percent of the annual salary, rounded", () => {
    assert.equal(placementFee(1_200_000, 10), 120_000);
    assert.equal(placementFee(1_235_000, 10), 123_500);
    assert.equal(placementFee(999_999, 10), 100_000);
  });

  it("never goes negative", () => {
    assert.equal(placementFee(0, 10), 0);
  });
});

describe("salaryCheck (guards the fee basis)", () => {
  it("passes a salary inside the posted range and above expectation", () => {
    assert.equal(
      salaryCheck(2_000_000, { salaryMin: 1_800_000, salaryMax: 2_500_000 }, 1_500_000),
      null,
    );
  });

  it("flags a salary below the posted minimum", () => {
    assert.match(
      salaryCheck(1_000_000, { salaryMin: 1_800_000, salaryMax: 2_500_000 }) ?? "",
      /below posted range/,
    );
  });

  it("flags a salary far above the posted maximum", () => {
    assert.match(
      salaryCheck(5_000_000, { salaryMin: 1_800_000, salaryMax: 2_500_000 }) ?? "",
      /far above posted range/,
    );
  });

  it("flags a salary well below the candidate expectation", () => {
    assert.match(salaryCheck(1_000_000, {}, 1_800_000) ?? "", /below candidate expectation/);
  });

  it("is neutral when there is nothing to compare against", () => {
    assert.equal(salaryCheck(1_000_000, {}, null), null);
  });
});
