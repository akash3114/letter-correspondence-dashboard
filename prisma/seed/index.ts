import "dotenv/config";

import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../generated/prisma/client";
import { readTemporaryPassword, seedAccess } from "./access";
import { resolveSeedAdminConfig } from "./admin-config";
import { seed } from "./seed";

const connectionString = process.env.DATABASE_URL;
if (!connectionString?.trim()) {
  throw new Error("DATABASE_URL must be set before seeding.");
}

// Resolve and validate the bootstrap identity before opening a connection, so
// a partial or invalid ENTRA configuration cannot touch the database.
const adminIdentity = resolveSeedAdminConfig(process.env);
const adminDisplayName = process.env.SEED_ADMIN_DISPLAY_NAME;

const db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

const log = (message: string) => console.log(`[seed] ${message}`);
const accessRequested =
  process.argv.includes("--access") || process.env.SEED_ACCESS === "true";

try {
  await seed(db, {
    adminUsername: adminIdentity.username,
    adminDisplayName,
    ...(adminIdentity.authSource === "LOCAL"
      ? {
          adminAuthSource: "LOCAL" as const,
          adminPassword: adminIdentity.password,
        }
      : {
          adminAuthSource: "ENTRA" as const,
          adminOid: adminIdentity.oid,
          adminTenantId: adminIdentity.tenantId,
        }),
    log,
  });

  if (accessRequested) {
    const temporaryPassword = await readTemporaryPassword();
    const result = await db.$transaction((tx) =>
      seedAccess(tx, {
        temporaryPassword,
        preserveUsername: adminIdentity.username,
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
