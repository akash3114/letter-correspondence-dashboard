import "dotenv/config";

import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../generated/prisma/client";
import { seed } from "./seed";

const connectionString = process.env.DATABASE_URL;
if (!connectionString?.trim()) {
  throw new Error("DATABASE_URL must be set before seeding.");
}

const db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

try {
  await seed(db, {
    adminUsername: process.env.SEED_ADMIN_USERNAME ?? "admin",
    adminPassword: process.env.SEED_ADMIN_PASSWORD,
    adminDisplayName: process.env.SEED_ADMIN_DISPLAY_NAME,
    log: (message) => console.log(`[seed] ${message}`),
  });
} finally {
  await db.$disconnect();
}
