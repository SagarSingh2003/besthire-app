import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isUsableEmail, normalizeCompanyDomain } from "../src/lib/leadgen-rules";
import {
  parseDraft,
  parseProofIdeas,
  proofIdeasFromJob,
  templateDraft,
} from "../src/lib/outreach-text";

describe("normalizeCompanyDomain", () => {
  it("strips scheme, www, path and port", () => {
    assert.equal(normalizeCompanyDomain("https://www.Acme.com/team?x=1"), "acme.com");
    assert.equal(normalizeCompanyDomain("ACME.COM."), "acme.com");
    assert.equal(normalizeCompanyDomain("http://localhost:4000/acme"), null);
    assert.equal(normalizeCompanyDomain(null), null);
  });
});

describe("isUsableEmail", () => {
  it("accepts site founder/pattern addresses only", () => {
    assert.equal(
      isUsableEmail({ address: "a@acme.com", tier: "site_founder", status: "valid", confidence: 0.9 }),
      true,
    );
    assert.equal(
      isUsableEmail({ address: "a@acme.com", tier: "guess", status: "valid", confidence: 0.3 }),
      false,
    );
    assert.equal(
      isUsableEmail({ address: "a@acme.com", tier: "site_pattern", status: "invalid", confidence: 0.2 }),
      false,
    );
    assert.equal(isUsableEmail(null), false);
  });
});

describe("parseProofIdeas", () => {
  const idea = {
    title: "A tiny demo",
    whyItFits: "Matches the JD",
    skills: ["Go"],
    steps: ["Plan it", "Build it"],
    deliverable: "A repo",
  };

  it("keeps exactly three complete ideas", () => {
    assert.equal(parseProofIdeas({ ideas: [idea, idea, idea] })?.length, 3);
  });

  it("rejects incomplete ideas", () => {
    assert.equal(parseProofIdeas({ ideas: [idea, { ...idea, steps: [] }, idea] }), null);
    assert.equal(parseProofIdeas({ ideas: [] }), null);
    assert.equal(parseProofIdeas(null), null);
  });
});

describe("proofIdeasFromJob", () => {
  it("always returns three ideas with steps and a deliverable", () => {
    const ideas = proofIdeasFromJob({
      title: "Backend Engineer",
      description: "jd",
      skills: ["Go", "Postgres"],
      niceToHaveSkills: [],
      workMode: "REMOTE",
      companyName: "Acme",
    });
    assert.equal(ideas.length, 3);
    assert.ok(ideas.every((idea) => idea.steps.length >= 3));
    assert.ok(ideas.every((idea) => idea.deliverable.length > 0));
    assert.ok(ideas.every((idea) => idea.source.length > 0));
  });

  it("marks ideas inferred when the pool comes from the candidate, not the JD", () => {
    const ideas = proofIdeasFromJob(
      {
        title: "Backend Engineer",
        description: "A company blurb, not a JD.",
        skills: [],
        niceToHaveSkills: [],
        workMode: "REMOTE",
        companyName: "Acme",
      },
      ["Go"],
    );
    assert.ok(ideas.every((idea) => idea.inferred));
  });
});

describe("parseDraft", () => {
  it("requires a subject, a real body and a dm", () => {
    assert.ok(parseDraft({ subject: "Hi", body: "x".repeat(80), dm: "quick note" }));
    assert.equal(parseDraft({ subject: "", body: "x".repeat(80), dm: "quick note" }), null);
    assert.equal(parseDraft({ subject: "Hi", body: "short", dm: "quick note" }), null);
    assert.equal(parseDraft({ subject: "Hi", body: "x".repeat(80) }), null);
  });

  it("caps the dm at LinkedIn's 300 characters including whitespace", () => {
    const parsed = parseDraft({ subject: "Hi", body: "x".repeat(80), dm: "word ".repeat(100) });
    assert.ok(parsed);
    assert.ok(parsed.dm.length <= 300);
  });
});

describe("templateDraft", () => {
  it("greets a known founder, signs with the candidate's first name and keeps the dm short", () => {
    const { subject, body, dm } = templateDraft({
      candidate: { name: "Sagar Singh", headline: "Backend engineer", summary: null, skills: ["Go"] },
      samples: [],
      job: {
        title: "Backend Engineer",
        description: "jd",
        skills: ["Go"],
        niceToHaveSkills: [],
        workMode: "REMOTE",
        companyName: "Acme",
      },
      founderName: "Ada Lovelace",
      emailFound: true,
    });
    assert.match(subject, /Sagar/);
    assert.match(subject, /Acme/);
    assert.match(body, /^Hi Ada,/);
    assert.match(body, /Best,\nSagar$/);
    assert.ok(dm.length > 0 && dm.length <= 300);
    assert.match(dm, /^Hi Ada/);
  });
});
