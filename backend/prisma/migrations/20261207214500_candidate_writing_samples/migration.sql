-- AlterTable
ALTER TABLE "candidate_profiles"
  ADD COLUMN "writing_samples" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
