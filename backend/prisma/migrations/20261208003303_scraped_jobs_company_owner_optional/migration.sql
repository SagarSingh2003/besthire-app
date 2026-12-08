-- CreateEnum
CREATE TYPE "JobSource" AS ENUM ('INHOUSE', 'SCRAPED');

-- AlterTable
ALTER TABLE "companies" ALTER COLUMN "ownerId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "job_posts" ADD COLUMN     "source" "JobSource" NOT NULL DEFAULT 'INHOUSE';
