import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { CandidateProfile } from "@prisma/client";
import { getUser, requireRole } from "../lib/auth";
import { requireCandidateProfile, profileForScoring } from "../lib/helpers";
import { prisma } from "../lib/prisma";
import {
  computeMissing,
  explainFit,
  unsatisfiedProofRequirements,
  type MissingField,
} from "../lib/scoring";
import { buildCandidateFeed } from "../lib/candidate-feed";
import {
  appRequirements,
  loadPublishedJob,
  proofRequirementsOf,
  submitApplication,
} from "../lib/apply";
import { classifyChatMessage, fallbackIntent } from "../lib/chat-agent";

const candidateOnly = requireRole("CANDIDATE");

const applyContextSchema = z.object({
  jobId: z.string().min(1),
  answers: z.record(z.unknown()).default({}),
});

const chatSchema = z.object({
  message: z.string().trim().min(1).max(2000),
  /** The job the user has open (or the card currently in view). */
  selectedJobId: z.string().min(1).nullable().optional(),
  /** Set while the agent is collecting the missing application fields. */
  applyContext: applyContextSchema.nullable().optional(),
});

const NO_SELECTION_REPLY =
  "Select a job first - tap one of the cards in the jobs list - then ask me again.";

const UNKNOWN_REPLY =
  "I can help with three things right now: find jobs that match you, check whether a job is a fit, or apply to it. Try “find me relevant jobs”, or select a job and ask “is this a fit?”.";

/** Exactly two next-step suggestions returned with every agent reply. */
const NEXT_STEPS = {
  search: ["Is this job a good fit?", "Apply to this job"],
  fit: ["Apply to this job", "Find more jobs that match me"],
  applied: ["Find more jobs that match me", "Is this job a good fit?"],
  applyPending: ["Cancel this application", "Find jobs that match me"],
  needsJob: ["Find jobs that match my profile", "Show me jobs posted directly on BestHire"],
  unknown: ["Find jobs that match my profile", "Is this job a good fit?"],
} as const;

type LoadedJob = Awaited<ReturnType<typeof loadPublishedJob>>;
type ApplyEvaluation = {
  missing: MissingField[];
  unsatisfied: ReturnType<typeof unsatisfiedProofRequirements>;
  proofs: { id: string }[];
  fit: ReturnType<typeof explainFit>;
};

/** The user's free-text answer -> the value the application field expects. */
function coerceAnswer(field: MissingField, raw: string): unknown {
  const value = raw.trim();
  if (field.questionType === "BOOLEAN") {
    if (/^(yes|y|true|sure|ok|okay)\b/i.test(value)) return true;
    if (/^(no|n|false)\b/i.test(value)) return false;
    return value;
  }
  if (field.questionType === "NUMBER") {
    const parsed = Number(value.replace(/[$,]/g, ""));
    return Number.isFinite(parsed) ? parsed : value;
  }
  if (field.questionType === "SELECT" && field.options?.length) {
    return field.options.find((option) => option.toLowerCase() === value.toLowerCase()) ?? value;
  }
  return value;
}

/**
 * Resolves a job the user named in the message ("apply to X for the Y role")
 * so an apply button can hand off without a card being selected.
 */
async function findNamedJob(title: string | null, companyName: string | null) {
  if (!title) return null;
  const match = (withCompany: boolean) =>
    prisma.jobPost.findFirst({
      where: {
        status: "PUBLISHED",
        title: { contains: title, mode: "insensitive" },
        ...(withCompany && companyName
          ? { company: { name: { contains: companyName, mode: "insensitive" } } }
          : {}),
      },
      include: { company: { select: { id: true, name: true, ownerId: true } } },
      orderBy: { createdAt: "desc" },
    });
  return (await match(true)) ?? (companyName ? await match(false) : null);
}

async function evaluateApply(
  profile: CandidateProfile,
  job: LoadedJob,
  answers: Record<string, unknown>,
): Promise<ApplyEvaluation> {
  const scoredProfile = profileForScoring(profile);
  const missing = computeMissing(scoredProfile, appRequirements(job), answers);
  // The compulsory assignment has its own submission link.
  if (job.assignment && !answers.assignmentUrl) {
    missing.unshift({
      field: "assignmentUrl",
      label: "Assignment submission link",
      type: "CUSTOM_QUESTION",
      questionType: "TEXT",
    });
  }
  const proofs = await prisma.proofOfWork.findMany({
    where: { candidateId: profile.id },
    orderBy: { createdAt: "desc" },
    take: 20,
  });
  return {
    missing,
    unsatisfied: unsatisfiedProofRequirements(proofRequirementsOf(job), proofs),
    proofs,
    fit: explainFit(scoredProfile, job),
  };
}

/** The "I need more from you" reply: one question at a time, answer in chat. */
function applyPrompt(job: LoadedJob, evaluation: ApplyEvaluation, answers: Record<string, unknown>) {
  const next = evaluation.missing[0] ?? null;
  const proofBlocked = evaluation.unsatisfied.length > 0;
  const options = next?.options?.length ? ` Options: ${next.options.join(", ")}.` : "";
  const reply = next
    ? `Before I can apply to ${job.title} at ${job.company.name}, I need your ${next.label.toLowerCase()}.${options}`
    : proofBlocked
      ? `I can apply to ${job.title}, but the role asks for proof of ${evaluation.unsatisfied
          .map((req) => req.skill ?? req.type ?? req.description ?? "work sample")
          .join(", ")}. Add it to your profile, then ask me again.`
      : `I still need a little more before I can apply to ${job.title}.`;

  return {
    intent: "APPLY" as const,
    reply,
    apply: {
      jobId: job.id,
      jobTitle: job.title,
      company: job.company.name,
      assignment: job.assignment ?? null,
      missing: evaluation.missing,
      unsatisfiedProofRequirements: evaluation.unsatisfied,
      fit: evaluation.fit,
      nextQuestion: next
        ? {
            field: next.field,
            label: next.label,
            questionType: next.questionType ?? null,
            options: next.options ?? null,
          }
        : null,
      context: { jobId: job.id, answers },
    },
    suggestions: NEXT_STEPS.applyPending,
  };
}

function appliedReply(job: LoadedJob, code: string, alreadyApplied: boolean) {
  return {
    intent: "APPLY" as const,
    reply: alreadyApplied
      ? `You already applied to ${job.title} - application ${code}.`
      : `Applied to ${job.title} at ${job.company.name}. Your application code is ${code}.`,
    applied: { code, jobTitle: job.title, company: job.company.name, alreadyApplied },
    suggestions: NEXT_STEPS.applied,
  };
}

/**
 * Constrained chat agent: one endpoint, three real actions backed by the same
 * services as the REST routes (feed ranking, fit explanation, application
 * submission). The model only routes; it never invents jobs or application data.
 */
export async function chatRoutes(app: FastifyInstance) {
  app.post("/candidate/chat", { preHandler: [candidateOnly] }, async (req) => {
    const user = getUser(req);
    const profile = await requireCandidateProfile(user.id);
    const body = chatSchema.parse(req.body);

    // While collecting application fields, the next message is normally the
    // answer - unless it cancels or clearly starts a new search.
    let applyContext = body.applyContext ?? null;
    if (applyContext) {
      if (/^(cancel|never ?mind|stop|forget (it|that))/i.test(body.message)) {
        return {
          intent: "APPLY" as const,
          reply: "Okay - I won't send that application.",
          applyCancelled: true,
          suggestions: NEXT_STEPS.search,
        };
      }
      if (["SEARCH_JOBS", "FIT_CHECK"].includes(fallbackIntent(body.message))) applyContext = null;
    }

    const selectedJob = body.selectedJobId ? await loadPublishedJob(body.selectedJobId) : null;
    const { intent, source, fitOnly, jobTitle, companyName } = await classifyChatMessage(
      body.message,
      { selectedJobTitle: selectedJob?.title ?? null },
    );
    // With an application in progress the message is an answer, whatever the
    // router would call it on its own.
    const effectiveIntent = applyContext ? "APPLY" : intent;

    if (effectiveIntent === "SEARCH_JOBS") {
      const jobSource = source === "ANY" ? undefined : source;
      // "Jobs that fit me" means real matches only - never a wall of noise.
      const minFit = fitOnly ? 50 : undefined;
      const feed = await buildCandidateFeed(profile, 1, 10, jobSource, minFit);
      const scope =
        source === "INHOUSE"
          ? " among jobs posted directly on BestHire"
          : source === "SCRAPED"
            ? " among scraped company-site jobs"
            : "";
      const count = feed.total > feed.items.length ? ` (out of ${feed.total})` : "";
      const plural = feed.items.length === 1 ? "" : "s";
      const fitNote = minFit !== undefined ? ` scoring ${minFit}+` : "";
      return {
        intent,
        source,
        reply:
          feed.items.length > 0
            ? `Here ${feed.items.length === 1 ? "is" : "are"} ${feed.items.length} role${plural}${fitNote} matched to you${scope}${count}.${
                source === "ANY" ? " In-house postings come first." : ""
              } Tap a card for the full job, or ask me if it's a fit.`
            : `I could not find any roles${fitNote} matching you${scope} right now. Try a wider search or check back soon.`,
        jobs: feed.items,
        total: feed.total,
        suggestions: NEXT_STEPS.search,
      };
    }

    if (effectiveIntent === "FIT_CHECK") {
      const job = selectedJob ?? (await findNamedJob(jobTitle, companyName));
      if (!job) {
        return {
          intent,
          reply: jobTitle
            ? `I could not find a published job for “${jobTitle}”. Tap one of the job cards and ask me again.`
            : NO_SELECTION_REPLY,
          suggestions: NEXT_STEPS.needsJob,
        };
      }
      const fit = explainFit(profileForScoring(profile), job);
      const verdict =
        fit.level === "STRONG"
          ? "a strong fit"
          : fit.level === "MEDIUM"
            ? "a medium fit"
            : "a low fit";
      return {
        intent,
        reply: `${job.title} at ${job.company.name} looks like ${verdict} - ${fit.score}/100.`,
        job: { id: job.id, title: job.title, company: job.company.name },
        fit,
        suggestions: NEXT_STEPS.fit,
      };
    }

    if (effectiveIntent === "APPLY") {
      // Answering the agent's question about an application already in progress.
      const job = applyContext
        ? await loadPublishedJob(applyContext.jobId)
        : (selectedJob ?? (await findNamedJob(jobTitle, companyName)));
      if (!job) {
        return {
          intent,
          reply: jobTitle
            ? `I could not find a published job for “${jobTitle}”. Tap one of the job cards and ask me again.`
            : NO_SELECTION_REPLY,
          suggestions: NEXT_STEPS.needsJob,
        };
      }

      const existing = await prisma.application.findUnique({
        where: { jobId_candidateId: { jobId: job.id, candidateId: profile.id } },
      });
      if (existing) return appliedReply(job, existing.code, true);

      const answers: Record<string, unknown> = applyContext ? { ...applyContext.answers } : {};
      let evaluation = await evaluateApply(profile, job, answers);

      if (applyContext) {
        const next = evaluation.missing[0];
        if (next) {
          const value = coerceAnswer(next, body.message);
          if (next.field === "assignmentUrl") {
            let valid = false;
            try {
              const url = new URL(String(value).trim());
              valid = url.protocol === "http:" || url.protocol === "https:";
            } catch {
              valid = false;
            }
            if (!valid) {
              return {
                ...applyPrompt(job, evaluation, answers),
                reply: "That does not look like a link - paste the assignment URL (https://…).",
              };
            }
          }
          answers[next.field] = value;
          evaluation = await evaluateApply(profile, job, answers);
        }
      }

      if (evaluation.missing.length > 0 || evaluation.unsatisfied.length > 0) {
        return applyPrompt(job, evaluation, answers);
      }

      const application = await submitApplication({
        userId: user.id,
        userEmail: user.email,
        jobId: job.id,
        proofIds: evaluation.proofs.map((proof) => proof.id),
        answers,
      });
      return appliedReply(job, application.code, false);
    }

    return { intent: "UNKNOWN" as const, reply: UNKNOWN_REPLY, suggestions: NEXT_STEPS.unknown };
  });
}
