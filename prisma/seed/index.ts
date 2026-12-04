import "dotenv/config";

import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../generated/prisma/client";
import { readTemporaryPassword, seedAccess } from "./access";
import { seed } from "./seed";

const connectionString = process.env.DATABASE_URL;
if (!connectionString?.trim()) {
  throw new Error("DATABASE_URL must be set before seeding.");
}

const db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

const adminUsername = process.env.SEED_ADMIN_USERNAME?.trim() || "admin";
const log = (message: string) => console.log(`[seed] ${message}`);
const accessRequested =
  process.argv.includes("--access") || process.env.SEED_ACCESS === "true";

try {
  await seed(db, {
    adminUsername,
    adminPassword: process.env.SEED_ADMIN_PASSWORD,
    adminDisplayName: process.env.SEED_ADMIN_DISPLAY_NAME,
    log,
  });

  if (accessRequested) {
    const temporaryPassword = await readTemporaryPassword();
    const result = await db.$transaction((tx) =>
      seedAccess(tx, {
        temporaryPassword,
        preserveUsername: adminUsername,
        log,
      }),
    );
    log(
      `Access seed complete: ${result.projectManagers} project managers, ${result.hoUsers} HO user, ${result.projectGrants} project grants, ${result.globalGrants} global grant.`,
    );
  }
} finally {
  await db.$disconnect();
}
