import { prisma } from "../src/lib/prisma";
import { hashPassword } from "../src/lib/auth";

/**
 * Keeps only the admin account.
 *
 * The old seed created two demo companies, a dozen jobs, demo proofs and
 * applications, and two demo candidates. They are removed here on every run
 * (cascades clean up their jobs, applications, proofs and notifications), so
 * existing databases are cleaned too - not just fresh ones.
 */
const LEGACY_DEMO_EMAILS = [
  "company@acme.demo",
  "hr@globex.demo",
  "candidate@demo.besthire",
  "priya@demo.besthire",
];

async function main() {
  const removed = await prisma.user.deleteMany({
    where: { email: { in: LEGACY_DEMO_EMAILS } },
  });

  const adminHash = await hashPassword("Admin123!");
  const admin = await prisma.user.upsert({
    where: { email: "admin@besthire.local" },
    update: {},
    create: {
      email: "admin@besthire.local",
      name: "BestHire Admin",
      passwordHash: adminHash,
      role: "ADMIN",
    },
  });

  console.log(`Removed ${removed.count} legacy demo account(s).`);
  console.log("\nSeed complete. Account:");
  console.log("  Admin: admin@besthire.local / Admin123!");
  console.log(`  Admin user id: ${admin.id}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
