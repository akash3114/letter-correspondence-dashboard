/*
 * Local development fixtures only — NOT the production seed (Person A owns `prisma/seed`).
 * Creates the dropdown masters the matter/letter forms need, one clearly-labelled test
 * entity/project, and the dev Super Admin used by the `lib/auth` stub.
 * Safe to run repeatedly: every row is upserted by a natural key.
 *
 *   npm run dev:fixtures
 */
import "dotenv/config";

import type { PartyKind } from "../generated/prisma/client";

const { db } = await import("../lib/db");
const { DEV_SUPER_ADMIN_USERNAME } = await import("../lib/auth");

// Dropdown values from Data/claims sheet.xlsx (Sheet1/Sheet2 validations).
const claimTypes = [
  ["COS", "Change of Scope"],
  ["COURT_ORDER", "Court Order"],
  ["RISK_CAUSE", "Risk and Cause"],
  ["PENALTY", "Penalty/Damages"],
  ["TOLL_REVENUE", "Toll Revenue"],
  ["GST", "GST"],
  ["INCOME_TAX", "Income Tax"],
  ["PROFESSIONAL_TAX", "Professional Tax"],
  ["VENDOR_CLAIM", "Vendor Claim"],
] as const;

const parties: readonly [string, PartyKind][] = [
  ["NWPPL", "SPV"],
  ["NEPPL", "SPV"],
  ["NSPPL", "SPV"],
  ["NHIT", "OTHER"],
  ["NHIIMPL", "OTHER"],
  ["NHAI", "NHAI"],
  ["NHAI RO", "NHAI"],
  ["Independent Engineer (IE)", "OTHER"],
  ["GMC", "OTHER"],
  ["Contractors", "CONTRACTOR"],
];

// Letter types; stored as DocumentType until Person A adds a LetterType master.
const letterTypes = [
  "Proposal",
  "Revised proposal",
  "Recommendation",
  "Observation",
  "Reply",
  "Approval",
  "Rejection",
  "Reminder",
  "Other",
];

async function main() {
  for (const [code, name] of claimTypes) {
    await db.claimType.upsert({
      where: { code },
      update: {},
      create: { code, name },
    });
  }

  for (const [name, kind] of parties) {
    const existing = await db.party.findFirst({ where: { name } });
    if (!existing) {
      await db.party.create({ data: { name, kind } });
    }
  }

  await db.status.upsert({
    where: { name: "Open" },
    update: {},
    create: { name: "Open", category: "OPEN", isInitial: true, sortOrder: 1 },
  });
  await db.status.upsert({
    where: { name: "Closed" },
    update: {},
    create: { name: "Closed", category: "CLOSED", sortOrder: 2 },
  });

  for (const name of letterTypes) {
    await db.documentType.upsert({
      where: { name },
      update: {},
      create: { name },
    });
  }

  const entity = await db.entity.upsert({
    where: { code: "DEVSPV" },
    update: {},
    create: { code: "DEVSPV", name: "Dev test SPV (fixture)" },
  });
  await db.project.upsert({
    where: { code: "DEVP1" },
    update: {},
    create: {
      code: "DEVP1",
      name: "Dev test project (fixture)",
      entityId: entity.id,
    },
  });

  const role = await db.role.upsert({
    where: { key: "SUPER_ADMIN" },
    update: {},
    create: { key: "SUPER_ADMIN", name: "Super Admin" },
  });
  await db.user.upsert({
    where: { username: DEV_SUPER_ADMIN_USERNAME },
    update: {},
    create: {
      username: DEV_SUPER_ADMIN_USERNAME,
      displayName: "Super Admin (dev)",
      // Not a real hash: this account cannot log in once real auth lands.
      passwordHash: "!dev-fixture-no-login",
      roleId: role.id,
    },
  });

  console.log("Dev fixtures are in place.");
}

try {
  await main();
} finally {
  await db.$disconnect();
}
