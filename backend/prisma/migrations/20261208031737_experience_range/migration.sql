-- AlterTable
ALTER TABLE "candidate_profiles" ALTER COLUMN "yearsOfExperience" SET DATA TYPE DOUBLE PRECISION;

-- AlterTable
ALTER TABLE "job_posts" ADD COLUMN     "experienceMax" DOUBLE PRECISION,
ADD COLUMN     "experienceMin" DOUBLE PRECISION;
