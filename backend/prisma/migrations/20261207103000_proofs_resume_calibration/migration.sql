-- Enums
CREATE TYPE "CompanySize" AS ENUM ('STARTUP', 'MNC');
CREATE TYPE "ResumeStatus" AS ENUM ('NONE', 'UPLOADED');
CREATE TYPE "CalibrationTestKey" AS ENUM ('PROOF_PREFERENCE', 'COMPANY_SIZE', 'COMP_VS_SECURITY');

-- Company size (used by calibration-aware feed ranking)
ALTER TABLE "companies" ADD COLUMN "companySize" "CompanySize";

-- Uploaded resume metadata (private object storage; access only via presigned URLs)
ALTER TABLE "candidate_profiles"
  ADD COLUMN "resumeObjectKey" TEXT,
  ADD COLUMN "resumeFileName" TEXT,
  ADD COLUMN "resumeStatus" "ResumeStatus" NOT NULL DEFAULT 'NONE',
  ADD COLUMN "resumeUploadedAt" TIMESTAMP(3);

-- Proofs: description (<=300 chars, required) replaces title.
-- type + skills are now derived server-side; existing rows keep their values.
UPDATE "proofs_of_work" SET "description" = "title" WHERE "description" IS NULL;
ALTER TABLE "proofs_of_work" ALTER COLUMN "description" SET NOT NULL;
ALTER TABLE "proofs_of_work" DROP COLUMN "title";

-- Calibration answers (one per test per candidate)
CREATE TABLE "calibration_responses" (
  "id" TEXT NOT NULL,
  "candidateId" TEXT NOT NULL,
  "testKey" "CalibrationTestKey" NOT NULL,
  "choice" TEXT NOT NULL,
  "optionsJson" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "calibration_responses_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "calibration_responses_candidateId_testKey_key"
  ON "calibration_responses"("candidateId", "testKey");
ALTER TABLE "calibration_responses"
  ADD CONSTRAINT "calibration_responses_candidateId_fkey"
  FOREIGN KEY ("candidateId") REFERENCES "candidate_profiles"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
