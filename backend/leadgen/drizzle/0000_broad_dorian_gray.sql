CREATE SCHEMA IF NOT EXISTS "leadgen";
--> statement-breakpoint
CREATE TYPE "leadgen"."company_status" AS ENUM('new', 'domain_resolved', 'enriched', 'needs_contact', 'skipped', 'failed');--> statement-breakpoint
CREATE TYPE "leadgen"."email_guess_status" AS ENUM('pending', 'verifying', 'completed', 'failed', 'suppressed');--> statement-breakpoint
CREATE TYPE "leadgen"."email_status" AS ENUM('valid', 'invalid', 'catch_all', 'unknown', 'risky', 'greylisted');--> statement-breakpoint
CREATE TYPE "leadgen"."email_tier" AS ENUM('site_founder', 'site_pattern', 'generic', 'guess');--> statement-breakpoint
CREATE TYPE "leadgen"."site_email_kind" AS ENUM('founder', 'personal', 'generic', 'support');--> statement-breakpoint
CREATE TYPE "leadgen"."skip_reason" AS ENUM('not_funding_news', 'wrong_page', 'not_software', 'too_large', 'no_domain');--> statement-breakpoint
CREATE TYPE "leadgen"."suppression_kind" AS ENUM('email', 'domain');--> statement-breakpoint
CREATE TABLE "leadgen"."companies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"domain" text,
	"registrable_domain" text,
	"linkedin_url" text,
	"source" text NOT NULL,
	"source_url" text NOT NULL,
	"round" text,
	"amount_text" text,
	"announced_at" timestamp with time zone,
	"status" "leadgen"."company_status" DEFAULT 'new' NOT NULL,
	"skip_reason" "leadgen"."skip_reason",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "companies_registrable_domain_key" UNIQUE("registrable_domain")
);
--> statement-breakpoint
CREATE TABLE "leadgen"."company_traces" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"step" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	"tokens_in" integer,
	"tokens_out" integer,
	"cost_usd" numeric(10, 6),
	"outcome" text NOT NULL,
	"detail" jsonb
);
--> statement-breakpoint
CREATE TABLE "leadgen"."crawl_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"url" text NOT NULL,
	"host" text NOT NULL,
	"status_code" integer,
	"attempt" integer DEFAULT 1 NOT NULL,
	"error" text,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "leadgen"."domain_patterns" (
	"domain" text PRIMARY KEY NOT NULL,
	"pattern" text,
	"evidence_count" integer DEFAULT 0 NOT NULL,
	"catch_all" boolean DEFAULT false NOT NULL,
	"mx_provider" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "leadgen"."email_guess_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"first_name" text NOT NULL,
	"last_name" text NOT NULL,
	"domain" text NOT NULL,
	"status" "leadgen"."email_guess_status" DEFAULT 'pending' NOT NULL,
	"needs_contact" boolean DEFAULT false NOT NULL,
	"best_email" text,
	"best_tier" "leadgen"."email_tier",
	"best_confidence" numeric(3, 2),
	"candidates" jsonb NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "leadgen"."events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ts" timestamp with time zone DEFAULT now() NOT NULL,
	"level" text NOT NULL,
	"kind" text NOT NULL,
	"company_id" uuid,
	"detail" jsonb
);
--> statement-breakpoint
CREATE TABLE "leadgen"."founder_emails" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"founder_id" uuid,
	"first_name" text NOT NULL,
	"last_name" text NOT NULL,
	"domain" text NOT NULL,
	"email" text NOT NULL,
	"tier" "leadgen"."email_tier" NOT NULL,
	"status" "leadgen"."email_status" DEFAULT 'unknown' NOT NULL,
	"confidence" numeric(3, 2) NOT NULL,
	"pattern" text,
	"verified_by" text,
	"verified_at" timestamp with time zone,
	"source_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "founder_emails_email_key" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "leadgen"."founders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"first_name" text NOT NULL,
	"last_name" text NOT NULL,
	"title" text,
	"evidence_url" text NOT NULL,
	"evidence_snippet" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "founders_company_name_key" UNIQUE("company_id","first_name","last_name")
);
--> statement-breakpoint
CREATE TABLE "leadgen"."scrape_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"items_found" integer DEFAULT 0 NOT NULL,
	"items_new" integer DEFAULT 0 NOT NULL,
	"error" text
);
--> statement-breakpoint
CREATE TABLE "leadgen"."site_emails" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"email" text NOT NULL,
	"kind" "leadgen"."site_email_kind" NOT NULL,
	"source_url" text,
	CONSTRAINT "site_emails_company_email_key" UNIQUE("company_id","email")
);
--> statement-breakpoint
CREATE TABLE "leadgen"."suppression_list" (
	"value" text PRIMARY KEY NOT NULL,
	"kind" "leadgen"."suppression_kind" NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "leadgen"."company_traces" ADD CONSTRAINT "company_traces_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "leadgen"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leadgen"."events" ADD CONSTRAINT "events_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "leadgen"."companies"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leadgen"."founder_emails" ADD CONSTRAINT "founder_emails_founder_id_founders_id_fk" FOREIGN KEY ("founder_id") REFERENCES "leadgen"."founders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leadgen"."founders" ADD CONSTRAINT "founders_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "leadgen"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leadgen"."site_emails" ADD CONSTRAINT "site_emails_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "leadgen"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "companies_status_idx" ON "leadgen"."companies" USING btree ("status");--> statement-breakpoint
CREATE INDEX "companies_source_idx" ON "leadgen"."companies" USING btree ("source");--> statement-breakpoint
CREATE INDEX "company_traces_company_id_idx" ON "leadgen"."company_traces" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "company_traces_step_idx" ON "leadgen"."company_traces" USING btree ("step");--> statement-breakpoint
CREATE INDEX "crawl_log_host_idx" ON "leadgen"."crawl_log" USING btree ("host");--> statement-breakpoint
CREATE INDEX "crawl_log_fetched_at_idx" ON "leadgen"."crawl_log" USING btree ("fetched_at");--> statement-breakpoint
CREATE INDEX "email_guess_requests_lookup_idx" ON "leadgen"."email_guess_requests" USING btree ("first_name","last_name","domain","created_at");--> statement-breakpoint
CREATE INDEX "email_guess_requests_domain_idx" ON "leadgen"."email_guess_requests" USING btree ("domain");--> statement-breakpoint
CREATE INDEX "email_guess_requests_expires_at_idx" ON "leadgen"."email_guess_requests" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "events_company_id_idx" ON "leadgen"."events" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "events_ts_idx" ON "leadgen"."events" USING btree ("ts");--> statement-breakpoint
CREATE INDEX "events_kind_idx" ON "leadgen"."events" USING btree ("kind");--> statement-breakpoint
CREATE INDEX "founder_emails_founder_id_idx" ON "leadgen"."founder_emails" USING btree ("founder_id");--> statement-breakpoint
CREATE INDEX "founder_emails_domain_idx" ON "leadgen"."founder_emails" USING btree ("domain");--> statement-breakpoint
CREATE INDEX "founders_company_id_idx" ON "leadgen"."founders" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "site_emails_company_id_idx" ON "leadgen"."site_emails" USING btree ("company_id");