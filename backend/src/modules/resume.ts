import { randomUUID } from "crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireRole, getUser } from "../lib/auth";
import { AppError, badRequest, notFound } from "../lib/errors";
import { requireCandidateProfile } from "../lib/helpers";
import { storageConfigured, presignPut, presignGet, headObject, getObjectBuffer, deleteObject, putObject } from "../lib/storage";
import { analyzePdf } from "../lib/pdf";
import { geminiConfigured } from "../lib/gemini";
import { extractResumeProfile, extractResumeProfileHeuristically } from "../lib/resume-extraction";

const candidateOnly = requireRole("CANDIDATE");

const MAX_RESUME_BYTES = 5 * 1024 * 1024; // 5 MB
const PDF_CONTENT_TYPE = "application/pdf";

// Simple in-memory extraction rate limit (per candidate, 5 per hour).
const extractionCalls = new Map<string, number[]>();
function allowExtraction(candidateId: string): boolean {
  const now = Date.now();
  const recent = (extractionCalls.get(candidateId) ?? []).filter((t) => now - t < 60 * 60 * 1000);
  if (recent.length >= 5) {
    extractionCalls.set(candidateId, recent);
    return false;
  }
  recent.push(now);
  extractionCalls.set(candidateId, recent);
  return true;
}

function assertStorage(): void {
  if (!storageConfigured()) {
    throw new AppError(503, "Resume storage is not configured (set S3_* variables)");
  }
}

function ownsKey(profileId: string, key: string): boolean {
  return key.startsWith(`candidates/${profileId}/`) && key.endsWith(".pdf") && !key.includes("..");
}

/** A safe display name for the stored PDF (never a path). */
function displayName(raw: string | null | undefined, fallback: string): string {
  const cleaned = (raw ?? "")
    .replace(/[\\/\r\n\t"]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  return cleaned || fallback;
}

const uploadUrlSchema = z.object({
  fileName: z.string().min(1).max(255),
  contentType: z.string().min(1).max(100),
  size: z.number().int().positive(),
});

const completeSchema = z.object({
  objectKey: z.string().min(1).max(500),
  // Original file name shown to the candidate and hiring company (optional).
  fileName: z.string().min(1).max(255).optional(),
});
const extractTextSchema = z.object({ text: z.string().trim().min(80).max(50_000) });

export async function resumeRoutes(app: FastifyInstance) {
  // Raw PDF bodies for the proxied upload fallback below.
  app.addContentTypeParser(
    PDF_CONTENT_TYPE,
    { parseAs: "buffer", bodyLimit: MAX_RESUME_BYTES },
    (_req, body, done) => done(null, body),
  );

  // 1) Presigned PUT for direct browser -> storage upload. The backend never sees the bytes.
  app.post("/candidate/resume/upload-url", { preHandler: [candidateOnly] }, async (req) => {
    assertStorage();
    const profile = await requireCandidateProfile(getUser(req).id);
    const body = uploadUrlSchema.parse(req.body);
    if (body.contentType !== PDF_CONTENT_TYPE) throw badRequest("Only PDF resumes are supported");
    if (body.size > MAX_RESUME_BYTES) throw badRequest("Resume must be 5 MB or smaller");

    const objectKey = `candidates/${profile.id}/${randomUUID()}.pdf`;
    const uploadUrl = await presignPut(objectKey, PDF_CONTENT_TYPE, 600);
    return {
      uploadUrl,
      objectKey,
      expiresIn: 600,
      headers: { "content-type": PDF_CONTENT_TYPE },
      maxBytes: MAX_RESUME_BYTES,
    };
  });

  // 1b) Fallback for browsers blocked by bucket CORS: accept the PDF here and store it.
  app.post(
    "/candidate/resume/file",
    { preHandler: [candidateOnly], bodyLimit: MAX_RESUME_BYTES },
    async (req) => {
      assertStorage();
      const profile = await requireCandidateProfile(getUser(req).id);
      const body = req.body;
      if (!Buffer.isBuffer(body) || body.length === 0) {
        throw badRequest("Send the resume PDF as the request body");
      }
      if (body.length > MAX_RESUME_BYTES) throw badRequest("Resume must be 5 MB or smaller");

      const objectKey = `candidates/${profile.id}/${randomUUID()}.pdf`;
      await putObject(objectKey, body, PDF_CONTENT_TYPE);
      const fileName = displayName(
        (req.query as { fileName?: string }).fileName,
        objectKey.split("/").pop() ?? "resume.pdf",
      );
      const updated = await prisma.candidateProfile.update({
        where: { id: profile.id },
        data: {
          resumeObjectKey: objectKey,
          resumeFileName: fileName,
          resumeStatus: "UPLOADED",
          resumeUploadedAt: new Date(),
        },
      });
      return {
        objectKey,
        resume: {
          status: updated.resumeStatus,
          fileName: updated.resumeFileName,
          uploadedAt: updated.resumeUploadedAt,
        },
      };
    },
  );

  // 2) Confirm upload: verify the object is really ours, a PDF, and within size limits.
  app.post("/candidate/resume/complete", { preHandler: [candidateOnly] }, async (req) => {
    assertStorage();
    const profile = await requireCandidateProfile(getUser(req).id);
    const { objectKey, fileName } = completeSchema.parse(req.body);
    if (!ownsKey(profile.id, objectKey)) throw badRequest("Invalid object key");

    const head = await headObject(objectKey);
    if (!head) throw notFound("Uploaded file not found");
    if (head.size > MAX_RESUME_BYTES || (head.contentType && head.contentType !== PDF_CONTENT_TYPE)) {
      await deleteObject(objectKey);
      throw badRequest("Uploaded file failed validation (must be a PDF under 5 MB)");
    }

    const updated = await prisma.candidateProfile.update({
      where: { id: profile.id },
      data: {
        resumeObjectKey: objectKey,
        resumeFileName: displayName(fileName, objectKey.split("/").pop() ?? "resume.pdf"),
        resumeStatus: "UPLOADED",
        resumeUploadedAt: new Date(),
      },
    });
    return {
      resume: { status: updated.resumeStatus, fileName: updated.resumeFileName, uploadedAt: updated.resumeUploadedAt },
    };
  });

  // 3) Extract a SUGGESTED profile (never saved). The frontend shows it editable.
  app.post("/candidate/resume/extract", { preHandler: [candidateOnly] }, async (req) => {
    assertStorage();
    if (!geminiConfigured()) {
      throw new AppError(503, "AI extraction is not configured (set GEMINI_API_KEY)");
    }
    const profile = await requireCandidateProfile(getUser(req).id);
    if (!profile.resumeObjectKey) throw notFound("Upload a resume first");
    if (!allowExtraction(profile.id)) throw new AppError(429, "Too many extractions — try again later");

    const t0 = Date.now();
    const buffer = await getObjectBuffer(profile.resumeObjectKey);
    req.log.info({ ms: Date.now() - t0, found: Boolean(buffer) }, "resume: storage fetch");
    if (!buffer) throw notFound("Uploaded resume not found");

    const t1 = Date.now();
    const analysis = await analyzePdf(buffer);
    req.log.info(
      { ms: Date.now() - t1, pages: analysis.pages, chars: analysis.charCount },
      "resume: pdf analysis",
    );
    if (!analysis.text.trim()) {
      return {
        suggestedProfile: null,
        reason: "noText",
        warnings: analysis.warnings,
        message: "No readable text in this PDF (it may be a scanned image). Fill the profile manually.",
      };
    }

    const t2 = Date.now();
    const ai = await extractResumeProfile(analysis.text);
    req.log.info({ ms: Date.now() - t2, ok: Boolean(ai) }, "resume: gemini extraction");
    // Model unavailable (quota/outage): still prefill what regexes can prove.
    const extracted = ai ?? extractResumeProfileHeuristically(analysis.text);

    return {
      suggestedProfile: extracted.profile,
      // Per-field citations from the resume. Internal: the UI does not render them.
      sources: extracted.sources,
      warnings: analysis.warnings,
      ...(ai
        ? {}
        : { warning: "AI extraction was unavailable - only what we could read automatically was filled." }),
      meta: {
        pages: analysis.pages,
        totalPages: analysis.totalPages,
        charCount: analysis.charCount,
        truncated: analysis.truncated,
      },
      note: "Nothing was saved. Review and edit, then PUT /candidate/profile to finalize.",
    };
  });

  // 3b) Same extraction from text the candidate pastes - works even when the
  // PDF is a scanned image or storage is unavailable.
  app.post("/candidate/resume/extract-text", { preHandler: [candidateOnly] }, async (req) => {
    if (!geminiConfigured()) {
      throw new AppError(503, "AI extraction is not configured (set GEMINI_API_KEY)");
    }
    const profile = await requireCandidateProfile(getUser(req).id);
    if (!allowExtraction(profile.id)) throw new AppError(429, "Too many extractions — try again later");
    const { text } = extractTextSchema.parse(req.body);
    const ai = await extractResumeProfile(text);
    const extracted = ai ?? extractResumeProfileHeuristically(text);
    return {
      suggestedProfile: extracted.profile,
      sources: extracted.sources,
      ...(ai
        ? {}
        : { warning: "AI extraction was unavailable - only what we could read automatically was filled." }),
      note: "Nothing was saved. Review and edit, then PUT /candidate/profile to finalize.",
    };
  });

  // Short-lived presigned GET for the candidate's own resume.
  app.get("/candidate/resume/url", { preHandler: [candidateOnly] }, async (req) => {
    assertStorage();
    const profile = await requireCandidateProfile(getUser(req).id);
    if (!profile.resumeObjectKey) throw notFound("No resume uploaded");
    const url = await presignGet(profile.resumeObjectKey, 900);
    return { url, expiresIn: 900 };
  });

  app.delete("/candidate/resume", { preHandler: [candidateOnly] }, async (req) => {
    const profile = await requireCandidateProfile(getUser(req).id);
    if (profile.resumeObjectKey && storageConfigured()) {
      await deleteObject(profile.resumeObjectKey);
    }
    await prisma.candidateProfile.update({
      where: { id: profile.id },
      data: {
        resumeObjectKey: null,
        resumeFileName: null,
        resumeStatus: "NONE",
        resumeUploadedAt: null,
      },
    });
    return { ok: true };
  });
}
