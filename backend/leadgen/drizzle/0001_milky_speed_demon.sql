ALTER TABLE "leadgen"."companies" ADD COLUMN "normalized_name" text;--> statement-breakpoint
ALTER TABLE "leadgen"."companies" ADD CONSTRAINT "companies_normalized_name_key" UNIQUE("normalized_name");