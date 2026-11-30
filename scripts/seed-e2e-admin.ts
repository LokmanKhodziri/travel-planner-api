import "dotenv/config";
import { prisma } from "../src/lib/prisma.js";
import { hashPassword } from "../src/services/password.js";

/**
 * Create the fixed admin account used by the Playwright feedback test.
 * Only for local/CI databases; never run this against production.
 */
async function main() {
  const email = (process.env.E2E_ADMIN_EMAIL ?? "admin123@travel.com").toLowerCase();
  const password = process.env.E2E_ADMIN_PASSWORD ?? "Admin123!";
  const name = "E2E Admin";
  const passwordHash = await hashPassword(password);

  const admin = await prisma.user.upsert({
    where: { email },
    create: {
      email,
      name,
      passwordHash,
      role: "ADMIN",
      emailVerified: new Date(),
    },
    update: {
      name,
      passwordHash,
      role: "ADMIN",
      emailVerified: new Date(),
    },
    select: { id: true, email: true, role: true },
  });

  console.log(`Seeded E2E admin ${admin.email} (${admin.role})`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
