import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { CalibrationTestKey as PrismaCalibrationTestKey } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { requireRole, getUser } from "../lib/auth";
import { badRequest } from "../lib/errors";
import { requireCandidateProfile } from "../lib/helpers";
import {
  buildCalibrationTests,
  derivePreferences,
  type CalibrationAnswer,
  type CalibrationTestKey,
} from "../lib/calibration";

const candidateOnly = requireRole("CANDIDATE");

const TEST_KEYS: CalibrationTestKey[] = ["PROOF_PREFERENCE", "COMPANY_SIZE", "COMP_VS_SECURITY"];

const responseSchema = z.object({
  testKey: z.enum(["PROOF_PREFERENCE", "COMPANY_SIZE", "COMP_VS_SECURITY"]),
  optionId: z.string().min(1).max(60),
});

async function loadAnswers(candidateId: string): Promise<CalibrationAnswer[]> {
  const rows = await prisma.calibrationResponse.findMany({ where: { candidateId } });
  return rows.map((r) => ({ testKey: r.testKey as CalibrationTestKey, choice: r.choice }));
}

export async function calibrationRoutes(app: FastifyInstance) {
  // The 3 scenarios with dynamic comp numbers + current state.
  app.get("/candidate/calibration", { preHandler: [candidateOnly] }, async (req) => {
    const profile = await requireCandidateProfile(getUser(req).id);
    const [rows, answers] = await Promise.all([
      prisma.calibrationResponse.findMany({ where: { candidateId: profile.id } }),
      loadAnswers(profile.id),
    ]);
    return {
      tests: buildCalibrationTests(profile),
      completed: rows.map((r) => ({ testKey: r.testKey, choice: r.choice, answeredAt: r.updatedAt })),
      done: rows.length === TEST_KEYS.length,
      preferences: derivePreferences(answers),
    };
  });

  // One pick per test. Re-answering replaces the previous choice.
  app.post("/candidate/calibration/response", { preHandler: [candidateOnly] }, async (req) => {
    const profile = await requireCandidateProfile(getUser(req).id);
    const body = responseSchema.parse(req.body);
    const test = buildCalibrationTests(profile).find((t) => t.key === body.testKey);
    if (!test) throw badRequest("Unknown calibration test");
    const option = test.options.find((o) => o.id === body.optionId);
    if (!option) {
      throw badRequest(`Invalid option for ${body.testKey}`, {
        allowed: test.options.map((o) => o.id),
      });
    }

    await prisma.calibrationResponse.upsert({
      where: { candidateId_testKey: { candidateId: profile.id, testKey: body.testKey as PrismaCalibrationTestKey } },
      create: {
        candidateId: profile.id,
        testKey: body.testKey as PrismaCalibrationTestKey,
        choice: option.id,
        optionsJson: { question: test.question, options: test.options } as never,
      },
      update: {
        choice: option.id,
        optionsJson: { question: test.question, options: test.options } as never,
      },
    });

    const answers = await loadAnswers(profile.id);
    return { saved: { testKey: body.testKey, choice: option.id }, preferences: derivePreferences(answers) };
  });

  app.get("/candidate/calibration/preferences", { preHandler: [candidateOnly] }, async (req) => {
    const profile = await requireCandidateProfile(getUser(req).id);
    return { preferences: derivePreferences(await loadAnswers(profile.id)) };
  });
}
