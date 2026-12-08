/**
 * Imports leadgen companies into BestHire as SCRAPED job postings.
 *
 * leadgen (same Postgres, `leadgen` schema) knows real companies, their
 * domains, founders and emails, but it does not extract job descriptions. When
 * no JD exists, the company blurb from the homepage meta description stands in
 * for one - the posting says so explicitly instead of inventing a role.
 *
 * Idempotent: companies are matched by domain (or name) and each job has a
 * stable `scraped-<domain>` slug, so re-running only refreshes the text.
 *
 *   npx tsx scripts/import-leadgen.ts
 */

import { prisma } from "../src/lib/prisma";
import { geminiJson } from "../src/lib/gemini";

interface LeadgenCompany {
  id: string;
  name: string;
  domain: string | null;
  linkedin_url: string | null;
  description: string | null;
  round: string | null;
  amount_text: string | null;
  source_url: string;
}

function scrapedSlug(domain: string, name: string): string {
  const base = (domain || name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `scraped-${base || "company"}`.slice(0, 80);
}

function buildDescription(company: LeadgenCompany): string {
  const lines: string[] = [`# ${company.name}`, ""];
  if (company.description) {
    lines.push(company.description, "");
  } else {
    lines.push("No company description was available from the website.", "");
  }

  lines.push(
    "> This posting was imported from LeadGen because no job description is available for this company yet. The text above is company information, not a JD.",
    "",
  );

  if (company.domain) lines.push(`- Website: https://${company.domain}`);
  if (company.linkedin_url) lines.push(`- LinkedIn: ${company.linkedin_url}`);
  if (company.round || company.amount_text) {
    lines.push(`- Funding: ${[company.round, company.amount_text].filter(Boolean).join(" · ")}`);
  }
  lines.push(`- Source: ${company.source_url}`);
  return lines.join("\n");
}

const SKILL_SCHEMA = {
  type: "OBJECT",
  properties: { skills: { type: "ARRAY", items: { type: "STRING" } } },
  required: ["skills"],
};

/**
 * Guesses the skills this company would most likely hire for when no JD
 * exists. Kept separate from `skills` so the UI can label them as inferred.
 */
async function inferSkills(company: LeadgenCompany): Promise<string[]> {
  const result = await geminiJson<{ skills: string[] }>({
    system:
      "You infer the skills a company most likely hires for from its public company info. " +
      "This is a best guess, never a job description. Stay inside the company's actual product, " +
      "industry and domain - do not invent a different business. Prefer short, concrete skill " +
      "names (e.g. 'RAG', 'prompt engineering', 'PostgreSQL'). Include at most two programming languages.",
    prompt: [
      `Company: ${company.name}`,
      `Website: ${company.domain ?? "unknown"}`,
      `Company description: ${company.description ?? "(none available)"}`,
      "",
      "List 5-8 skills this company would most likely look for in an engineer.",
    ].join("\n"),
    schema: SKILL_SCHEMA,
    temperature: 0.2,
    maxOutputTokens: 512,
  });
  const skills = Array.isArray(result?.skills) ? result.skills : [];
  return [...new Set(skills.map((skill) => skill.trim()).filter(Boolean))].slice(0, 8);
}

async function main(): Promise<void> {
  const refresh = process.argv.includes("--refresh");
  const rows = await prisma.$queryRaw<LeadgenCompany[]>`
    select id, name, domain, linkedin_url, description, round, amount_text, source_url
    from leadgen.companies
    where domain is not null
    order by created_at
  `;

  let created = 0;
  let updated = 0;

  for (const row of rows) {
    const domain = row.domain as string;

    const existingCompany =
      (await prisma.company.findFirst({ where: { domain } })) ??
      (await prisma.company.findFirst({ where: { name: row.name } }));

    const company = existingCompany
      ? await prisma.company.update({
          where: { id: existingCompany.id },
          data: {
            domain,
            description: row.description ?? existingCompany.description,
            website: existingCompany.website ?? `https://${domain}`,
          },
        })
      : await prisma.company.create({
          data: {
            name: row.name,
            domain,
            website: `https://${domain}`,
            description: row.description,
          },
        });

    const slug = scrapedSlug(domain, row.name);
    const existingJob = await prisma.jobPost.findUnique({ where: { slug } });
    const inferredSkills =
      existingJob && existingJob.inferredSkills.length > 0 && !refresh
        ? existingJob.inferredSkills
        : await inferSkills(row);

    const data = {
      companyId: company.id,
      title: `Open role at ${row.name}`,
      description: buildDescription(row),
      skills: [] as string[],
      niceToHaveSkills: [] as string[],
      inferredSkills,
      workMode: "REMOTE",
      location: null,
      salaryMin: null,
      salaryMax: null,
      status: "PUBLISHED" as const,
      source: "SCRAPED" as const,
    };

    if (existingJob) {
      await prisma.jobPost.update({ where: { id: existingJob.id }, data });
      updated += 1;
    } else {
      await prisma.jobPost.create({ data: { ...data, slug } });
      created += 1;
    }
  }

  console.log(`leadgen companies: ${rows.length} · jobs created: ${created} · updated: ${updated}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
