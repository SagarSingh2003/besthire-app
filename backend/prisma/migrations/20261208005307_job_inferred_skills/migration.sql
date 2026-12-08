-- AlterTable
ALTER TABLE "job_posts" ADD COLUMN     "inferredSkills" TEXT[] DEFAULT ARRAY[]::TEXT[];
