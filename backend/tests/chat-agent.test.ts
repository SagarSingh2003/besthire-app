import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fallbackFitOnly, fallbackIntent, fallbackSourceFilter } from "../src/lib/chat-agent";

describe("fallbackIntent", () => {
  it("routes job-search phrasing", () => {
    assert.equal(fallbackIntent("find me relevant jobs"), "SEARCH_JOBS");
    assert.equal(fallbackIntent("show any openings that match my skills"), "SEARCH_JOBS");
    assert.equal(fallbackIntent("what jobs are there"), "SEARCH_JOBS");
  });

  it("routes apply phrasing", () => {
    assert.equal(fallbackIntent("apply to this job"), "APPLY");
    assert.equal(fallbackIntent("send my application"), "APPLY");
  });

  it("routes fit phrasing", () => {
    assert.equal(fallbackIntent("is this a good fit for me?"), "FIT_CHECK");
    assert.equal(fallbackIntent("am I qualified for this role"), "FIT_CHECK");
  });

  it("prefers search when the user asks to find matching jobs", () => {
    assert.equal(fallbackIntent("find jobs that fit my profile"), "SEARCH_JOBS");
  });

  it("falls back to unknown for unsupported requests", () => {
    assert.equal(fallbackIntent("what's the weather today?"), "UNKNOWN");
    assert.equal(fallbackIntent("write a cover letter for me"), "UNKNOWN");
  });
});

describe("fallbackSourceFilter", () => {
  it("detects in-house requests", () => {
    assert.equal(
      fallbackSourceFilter("show me jobs that fit me and are posted directly on the platform"),
      "INHOUSE",
    );
    assert.equal(fallbackSourceFilter("only in-house jobs please"), "INHOUSE");
    assert.equal(fallbackSourceFilter("jobs posted here"), "INHOUSE");
  });

  it("detects scraped requests", () => {
    assert.equal(fallbackSourceFilter("show me scraped jobs"), "SCRAPED");
    assert.equal(fallbackSourceFilter("only imported roles"), "SCRAPED");
    assert.equal(fallbackSourceFilter("jobs from company sites"), "SCRAPED");
  });

  it("defaults to the in-house-first mix", () => {
    assert.equal(fallbackSourceFilter("find me jobs"), "ANY");
    assert.equal(fallbackSourceFilter("remote roles that match my skills"), "ANY");
  });
});

describe("fallbackFitOnly", () => {
  it("flags requests for jobs that fit the candidate", () => {
    assert.equal(fallbackFitOnly("show jobs that fit me"), true);
    assert.equal(fallbackFitOnly("find roles matching my profile"), true);
    assert.equal(fallbackFitOnly("any relevant openings?"), true);
  });

  it("stays false for a plain browse", () => {
    assert.equal(fallbackFitOnly("show me all jobs"), false);
    assert.equal(fallbackFitOnly("browse in-house roles"), false);
  });
});
