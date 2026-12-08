// End-to-end demo against the real dev database, with recorded pages and a
// local fake SMTP server instead of the network. Shows what was scraped, how
// (traces + crawl_log), and the email-verification result.
//
//   npx tsx scripts/demo-e2e.ts
//
// It seeds one clearly fake company (Acme AI, acme-demo.test) and leaves it in
// the database for inspection. The cleanup SQL is printed at the end.

import "dotenv/config";
import { createDb } from "../src/db/client.js";
import { DrizzleCrawlLogStore } from "../src/db/crawl-log-store.js";
import { DrizzleEmailGuessStore } from "../src/db/email-guess-store.js";
import { DrizzleStage6Store } from "../src/db/stage6-store.js";
import { EmailGuessService } from "../src/lib/email/email-guess-service.js";
import { finalizeCompanyContact } from "../src/lib/email/company-contact.js";
import { VerificationQueue } from "../src/lib/email/queue.js";
import { HttpClient } from "../src/lib/http/http-client.js";
import { HostRateLimiter } from "../src/lib/http/token-bucket.js";
import { parseConfig } from "../src/lib/config.js";
import { enrichCompany } from "../src/lib/enrich/enrich.js";
import { resolveCompanyDomain } from "../src/lib/resolve/resolve.js";
import { SmtpVerifier } from "../src/lib/verifiers/smtp.js";
import { startFakeSmtp } from "../tests/helpers/fake-smtp.js";

const DOMAIN = "acme-demo.test";
const ARTICLE_URL = "https://news.example.test/acme-demo-raises";

const PAGES: Record<string, string> = {
  [ARTICLE_URL]: `<html><body>
    <p>Acme AI, a compliance startup, raised $12M in Series A.</p>
    <p><a href="https://${DOMAIN}">Acme AI</a></p>
  </body></html>`,
  [`https://${DOMAIN}/`]: `<html><head>
      <title>Acme AI - compliance automation</title>
      <meta name="description" content="Acme AI builds compliance software.">
    </head><body><p>We build software for developer teams.</p></body></html>`,
  [`https://${DOMAIN}/team`]: `<html><body><main>
      <h1>Our team</h1>
      <p>Jane Doe is the co-founder and CEO of Acme AI.</p>
      <p>Contact: jane.doe@${DOMAIN}, hello@${DOMAIN}, support@${DOMAIN}</p>
      <a href="https://www.linkedin.com/company/acme-ai">LinkedIn</a>
    </main></body></html>`,
};

const fixtureFetch: typeof fetch = async (input) => {
  const url = String(input);
  const body = PAGES[url];
  return body === undefined
    ? new Response("", { status: 404 })
    : new Response(body, { status: 200, headers: { "content-type": "text/html" } });
};

function section(title: string): void {
  console.log(`\n=== ${title} ===`);
}

async function main(): Promise<void> {
  const config = parseConfig(process.env);
  const { db, pool } = createDb(config.DATABASE_URL);

  // Fresh demo rows on every run.
  await pool.query(`delete from leadgen.events where company_id in (select id from leadgen.companies where domain = $1)`, [DOMAIN]);
  await pool.query(`delete from leadgen.companies where domain = $1`, [DOMAIN]);
  await pool.query(`delete from leadgen.founder_emails where domain = $1`, [DOMAIN]);
  await pool.query(`delete from leadgen.email_guess_requests where domain = $1`, [DOMAIN]);
  await pool.query(`delete from leadgen.domain_patterns where domain = $1`, [DOMAIN]);
  await pool.query(`delete from leadgen.crawl_log where host = $1 or url = $2`, [DOMAIN, ARTICLE_URL]);

  const inserted = await pool.query(
    `insert into leadgen.companies (name, normalized_name, source, source_url, status)
     values ('Acme AI', 'acme ai', 'demo', $1, 'new') returning id`,
    [ARTICLE_URL],
  );
  const companyId = inserted.rows[0]?.id as string;

  const crawlLog = new DrizzleCrawlLogStore(db);
  const http = new HttpClient({
    userAgent: `besthire-leadgen-demo/0.1 (+${config.CONTACT_EMAIL})`,
    timeoutMs: config.HTTP_TIMEOUT_MS,
    maxRedirects: config.HTTP_MAX_REDIRECTS,
    rateLimiter: new HostRateLimiter({ capacity: 50, refillPerSecond: 50 }),
    fetchImpl: fixtureFetch,
    onAttempt: (attempt) => crawlLog.record(attempt),
  });
  const stage6 = new DrizzleStage6Store(db);

  section("1. resolve-domain");
  console.log(await resolveCompanyDomain({ store: stage6, http }, companyId, { isLastAttempt: true }));

  section("2. enrich-company");
  const enqueued: Array<{ firstName: string; lastName: string; domain: string }> = [];
  console.log(
    await enrichCompany(
      {
        store: stage6,
        http,
        llm: {
          enabled: true,
          extractFounders: async ({ text }) => ({
            founders: text.includes("Jane Doe")
              ? [
                  {
                    name: "Jane Doe",
                    title: "Co-founder & CEO",
                    evidence_snippet: "Jane Doe is the co-founder and CEO",
                  },
                  // Dropped by the code checks: snippet is not on the page.
                  { name: "Ghost Person", title: "Founder", evidence_snippet: "Ghost is a founder" },
                ]
              : [],
          }),
        },
        enqueueGuessEmails: async (payload) => {
          enqueued.push(payload);
        },
      },
      companyId,
      { isLastAttempt: true },
    ),
  );
  console.log("enqueued guess-emails:", enqueued);

  section("3. guess-emails + SMTP verification (fake mail server)");
  const smtpServer = await startFakeSmtp({ accepted: [`jane.doe@${DOMAIN}`] });
  try {
    const verificationQueue = new VerificationQueue();
    const smtp = new SmtpVerifier({
      port: smtpServer.port,
      timeoutMs: 1_000,
      resolveMx: async () => [{ exchange: "127.0.0.1", priority: 10 }],
      resolveHost: async () => ["127.0.0.1"],
      randomLocal: () => "zzq7x4k9m2v8",
    });
    const service = new EmailGuessService({
      store: new DrizzleEmailGuessStore(db),
      verifier: smtp,
      queue: verificationQueue,
      onVerified: async ({ domain }) => {
        console.log("finalizeCompanyContact:", await finalizeCompanyContact(stage6, domain));
      },
    });
    for (const payload of enqueued) {
      const response = await service.submit(payload);
      console.log(
        `POST /v1/email-guess ${payload.firstName} ${payload.lastName}@${payload.domain} -> ${response.candidates
          .map((c) => `${c.email} [${c.tier} ${c.confidence}]`)
          .join(", ")}`,
      );
    }
    await verificationQueue.idle();
    console.log("SMTP commands seen by the fake server:", smtpServer.commands.length);
    console.log("DATA ever sent:", smtpServer.commands.some((c) => c.toUpperCase().startsWith("DATA")));
  } finally {
    await smtpServer.close();
  }

  section("4. What is in the database");
  const company = await pool.query(
    `select name, domain, registrable_domain, linkedin_url, status, skip_reason, failure_reason
       from leadgen.companies where id = $1`,
    [companyId],
  );
  console.log("company:", company.rows[0]);

  const founders = await pool.query(
    `select first_name, last_name, title from leadgen.founders where company_id = $1`,
    [companyId],
  );
  console.log(`people scraped (founders): ${founders.rowCount}`);
  console.table(founders.rows);

  const emails = await pool.query(
    `select email, kind from leadgen.site_emails where company_id = $1 order by email`,
    [companyId],
  );
  console.log("site emails:", emails.rows);

  const patterns = await pool.query(
    `select domain, pattern, evidence_count, mx_provider, catch_all from leadgen.domain_patterns where domain = $1`,
    [DOMAIN],
  );
  console.log("domain pattern:", patterns.rows[0]);

  const verified = await pool.query(
    `select email, tier, status, confidence, verified_by from leadgen.founder_emails where domain = $1 order by email`,
    [DOMAIN],
  );
  console.log("email finding results:");
  console.table(verified.rows);

  const traces = await pool.query(
    `select step, outcome from leadgen.company_traces where company_id = $1 order by started_at, step`,
    [companyId],
  );
  console.log("how it was scraped (traces):", traces.rows.map((r) => `${r.step}:${r.outcome}`));

  const crawl = await pool.query(
    `select url, status_code, attempt, error from leadgen.crawl_log
      where host = $1 or url = $2 order by fetched_at`,
    [DOMAIN, ARTICLE_URL],
  );
  console.log(`HTTP attempts logged: ${crawl.rowCount}`);
  console.table(crawl.rows);

  section("5. Inspect it yourself");
  console.log(`curl -s -H 'x-api-key: <your key>' localhost:4100/v1/companies/${companyId} | jq
npm run status
psql "$DATABASE_URL" -c "select step, outcome, detail from leadgen.company_traces where company_id = '${companyId}' order by started_at;"`);

  section("6. Cleanup");
  console.log(`delete from leadgen.events where company_id = '${companyId}';
delete from leadgen.companies where id = '${companyId}';
delete from leadgen.founder_emails where domain = '${DOMAIN}';
delete from leadgen.domain_patterns where domain = '${DOMAIN}';
delete from leadgen.crawl_log where host = '${DOMAIN}' or url = '${ARTICLE_URL}';`);

  await pool.end();
}

void main();
