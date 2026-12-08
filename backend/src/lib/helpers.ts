import { randomBytes } from "crypto";
import type { CandidateProfile, Company, JobPost } from "@prisma/client";
import { prisma } from "./prisma";
import { notFound, forbidden } from "./errors";

/** Loads the caller's candidate profile (auto-created at registration). */
export async function requireCandidateProfile(userId: string): Promise<CandidateProfile> {
  const profile = await prisma.candidateProfile.findUnique({ where: { userId } });
  if (!profile) throw notFound("Candidate profile not found — complete onboarding first");
  return profile;
}

/** Loads the caller's company, or 404s with an onboarding hint. */
export async function requireCompany(userId: string): Promise<Company> {
  const company = await prisma.company.findUnique({ where: { ownerId: userId } });
  if (!company) throw notFound("Company profile not found — create it via POST /api/company/profile first");
  return company;
}

/** Loads a job and asserts the caller owns it (via their company). */
export async function requireOwnedJob(userId: string, jobId: string): Promise<JobPost> {
  const company = await requireCompany(userId);
  const job = await prisma.jobPost.findFirst({ where: { id: jobId, companyId: company.id } });
  if (!job) throw forbidden("Job not found for your company");
  return job;
}

export async function notify(
  userId: string,
  type: string,
  title: string,
  body?: string,
  payload?: Record<string, unknown>,
): Promise<void> {
  await prisma.notification.create({
    data: { userId, type, title, body, payload: (payload ?? undefined) as never, channel: "IN_APP" },
  });
}

export function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

export async function uniqueJobSlug(title: string): Promise<string> {
  const base = slugify(title) || "job";
  for (let attempt = 0; attempt < 5; attempt++) {
    const slug = attempt === 0 ? base : `${base}-${randomBytes(3).toString("hex")}`;
    const exists = await prisma.jobPost.findUnique({ where: { slug } });
    if (!exists) return slug;
  }
  return `${base}-${randomBytes(6).toString("hex")}`;
}

/** BH-XXXXXX attribution code shown on every application payload. */
export function generateApplicationCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no easily-confused chars
  const bytes = randomBytes(6);
  let code = "";
  for (const b of bytes) code += alphabet[b % alphabet.length];
  return `BH-${code}`;
}

export function pagination(query: { page?: unknown; limit?: unknown }): { page: number; limit: number; skip: number } {
  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(query.limit) || 20));
  return { page, limit, skip: (page - 1) * limit };
}

/** Shape a profile for the pure scoring/prefill helpers (links flattened). */
export function profileForScoring(profile: CandidateProfile) {
  return {
    ...profile,
    links: {
      githubUrl: profile.githubUrl,
      linkedinUrl: profile.linkedinUrl,
      portfolioUrl: profile.portfolioUrl,
    },
  };
}
