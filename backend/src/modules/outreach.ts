// Candidate outreach: company/founder details from leadgen, proof ideas from
// the JD, and a cold email drafted in the candidate's own voice.

import type { FastifyInstance } from "fastify";
import { prisma } from "../lib/prisma";
import { requireRole, getUser } from "../lib/auth";
import { badRequest, notFound } from "../lib/errors";
import { requireCandidateProfile } from "../lib/helpers";
import { findLeadgenContact } from "../lib/leadgen";
import { draftOutreachEmail, suggestProofIdeas, type OutreachJob } from "../lib/outreach";

const candidateOnly = requireRole("CANDIDATE");

async function loadJob(slugOrId: string) {
  const job = await prisma.jobPost.findFirst({
    where: { status: "PUBLISHED", OR: [{ slug: slugOrId }, { id: slugOrId }] },
    include: {
      company: {
        select: {
          id: true,
          name: true,
          website: true,
          domain: true,
          industry: true,
          description: true,
          // In-house companies signed up with an email - use it when leadgen has none.
          owner: { select: { name: true, email: true } },
        },
      },
    },
  });
  if (!job) throw notFound("Job not found");
  return job;
}

function outreachJobOf(job: Awaited<ReturnType<typeof loadJob>>): OutreachJob {
  return {
    title: job.title,
    description: job.description,
    skills: job.skills,
    niceToHaveSkills: job.niceToHaveSkills,
    workMode: job.workMode,
    companyName: job.company.name,
  };
}

export async function outreachRoutes(app: FastifyInstance) {
  // Company/founder details from leadgen, if this company has a record there.
  // In-house companies also signed up with an email, so fall back to that.
  app.get("/candidate/jobs/:slugOrId/contact", { preHandler: [candidateOnly] }, async (req) => {
    const { slugOrId } = req.params as { slugOrId: string };
    const job = await loadJob(slugOrId);
    const leadgen = await findLeadgenContact({
      domain: job.company.domain ?? job.company.website,
      companyName: job.company.name,
    });

    const ownerEmail = job.company.owner?.email ?? null;
    let contact = leadgen;
    if ((!contact || !contact.email) && ownerEmail) {
      contact = {
        companyId: contact?.companyId ?? job.company.id,
        companyName: contact?.companyName ?? job.company.name,
        domain: contact?.domain ?? job.company.domain ?? null,
        linkedinUrl: contact?.linkedinUrl ?? null,
        founders:
          contact && contact.founders.length > 0
            ? contact.founders
            : [{ name: job.company.owner?.name ?? `${job.company.name} hiring team`, title: "Hiring team" }],
        email: { address: ownerEmail, tier: "company", status: "valid", confidence: 1 },
      };
    }
    return { contact };
  });

  // 3 proof-of-work ideas sourced from the JD, with steps to build each.
  app.post("/candidate/jobs/:slugOrId/proof-ideas", { preHandler: [candidateOnly] }, async (req) => {
    const profile = await requireCandidateProfile(getUser(req).id);
    const { slugOrId } = req.params as { slugOrId: string };
    const job = await loadJob(slugOrId);
    return suggestProofIdeas({
      job: outreachJobOf(job),
      candidateSkills: profile.skills,
    });
  });

  // A cold email in the candidate's style. Their writing samples live on the
  // candidate profile (PUT /candidate/profile { writingSamples }).
  app.post("/candidate/jobs/:slugOrId/outreach-draft", { preHandler: [candidateOnly] }, async (req) => {
    const user = getUser(req);
    const profile = await requireCandidateProfile(user.id);
    if (profile.writingSamples.length === 0) {
      throw badRequest("Add a writing sample to your profile first", {
        field: "writingSamples",
      });
    }

    const { slugOrId } = req.params as { slugOrId: string };
    const job = await loadJob(slugOrId);
    const [dbUser, contact] = await Promise.all([
      prisma.user.findUnique({ where: { id: user.id }, select: { name: true } }),
      findLeadgenContact({
        domain: job.company.domain ?? job.company.website,
        companyName: job.company.name,
      }),
    ]);

    const founderName = contact?.founders[0]?.name ?? null;
    const result = await draftOutreachEmail({
      candidate: {
        name: dbUser?.name ?? "A candidate",
        headline: profile.headline,
        summary: profile.summary,
        skills: profile.skills,
        experiences: Array.isArray(profile.experiences)
          ? (profile.experiences as { title?: string; company?: string; description?: string }[])
          : [],
      },
      samples: profile.writingSamples,
      job: outreachJobOf(job),
      founderName,
      emailFound: Boolean(contact?.email),
    });

    return {
      ...result,
      founderName,
      founderEmail: contact?.email?.address ?? null,
    };
  });
}
