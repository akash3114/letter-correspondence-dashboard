/*
 * Local development fixtures only — NOT the production seed (Person A owns `prisma/seed`).
 * Creates the dropdown masters the matter/letter forms need, one clearly-labelled test
 * entity/project.
 * Safe to run repeatedly: every row is upserted by a natural key.
 *
 *   npm run dev:fixtures
 */
import "dotenv/config";

import type { PartyKind } from "../generated/prisma/client";

const { db } = await import("../lib/db");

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

const matterFixtures = [
  {
    number: "DEV-2026-0001",
    projectCode: "KRK",
    claimType: "Change of Scope",
    status: "Active/Open",
    subject: "Additional service road and drainage scope",
    description:
      "Variation request for utility diversion and additional drainage works.",
    priority: "High",
    raisedBy: "NWPPL",
    raisedAgainst: "NHAI",
    claimedCrore: 12.5,
    approvedCrore: 7.5,
    settledCrore: 2,
    ageingDays: 4,
    closed: false,
  },
  {
    number: "DEV-2026-0002",
    projectCode: "RKJL",
    claimType: "Risk and Cause",
    status: "Awaiting Response",
    subject: "Monsoon damage to completed pavement layers",
    description:
      "Compensation claim for restoration after exceptional rainfall.",
    priority: "High",
    raisedBy: "Contractors",
    raisedAgainst: "NHAI RO",
    claimedCrore: 18.75,
    approvedCrore: 0,
    settledCrore: 0,
    ageingDays: 12,
    closed: false,
  },
  {
    number: "DEV-2026-0003",
    projectCode: "CHK",
    claimType: "Court Order",
    status: "Under Review",
    subject: "Court-directed release of retained guarantee",
    priority: "Critical",
    raisedBy: "NHIT",
    raisedAgainst: "NHAI",
    claimedCrore: 8.4,
    approvedCrore: 6.2,
    settledCrore: 4,
    ageingDays: 25,
    closed: false,
  },
  {
    number: "DEV-2026-0004",
    projectCode: "OB",
    claimType: "Penalty/Damages",
    status: "Active/Open",
    subject: "Review of delay damages assessment",
    priority: "Medium",
    raisedBy: "NHIIMPL",
    raisedAgainst: "NHAI RO",
    claimedCrore: 2.15,
    approvedCrore: 1.1,
    settledCrore: 0,
    ageingDays: 18,
    closed: false,
  },
  {
    number: "DEV-2026-0005",
    projectCode: "NR",
    claimType: "Toll Revenue",
    status: "Completion Submitted",
    subject: "Toll revenue reconciliation for diversion period",
    priority: "High",
    raisedBy: "NHIT",
    raisedAgainst: "NHAI",
    claimedCrore: 65,
    approvedCrore: 50,
    settledCrore: 38,
    ageingDays: 45,
    closed: false,
  },
  {
    number: "DEV-2026-0006",
    projectCode: "MH",
    claimType: "GST",
    status: "Settled/Closed",
    subject: "GST reimbursement for approved change order",
    priority: "Medium",
    raisedBy: "NSPPL",
    raisedAgainst: "NHAI",
    claimedCrore: 4.8,
    approvedCrore: 4.2,
    settledCrore: 4.2,
    ageingDays: 112,
    closed: true,
  },
  {
    number: "DEV-2026-0007",
    projectCode: "BS",
    claimType: "Income Tax",
    status: "Reopen Requested",
    subject: "Reassessment of TDS adjustment",
    priority: "Medium",
    raisedBy: "NHIT",
    raisedAgainst: "NHAI RO",
    claimedCrore: 1.35,
    approvedCrore: 0.9,
    settledCrore: 0.65,
    ageingDays: 180,
    closed: true,
  },
  {
    number: "DEV-2026-0008",
    projectCode: "GMP",
    claimType: "Vendor Claim",
    status: "Clarification Required",
    subject: "Material price variation by paving contractor",
    priority: "High",
    raisedBy: "Contractors",
    raisedAgainst: "NHIT",
    claimedCrore: 5.6,
    approvedCrore: 3.2,
    settledCrore: 1.8,
    ageingDays: 72,
    closed: false,
  },
  {
    number: "DEV-2026-0009",
    projectCode: "AS",
    claimType: "Court Order",
    status: "Under Review",
    subject: "Land-access interim order and compensation",
    priority: "Critical",
    raisedBy: "NHAI RO",
    raisedAgainst: "NHIT",
    claimedCrore: 14.2,
    approvedCrore: 9.5,
    settledCrore: 7,
    ageingDays: 96,
    closed: false,
  },
  {
    number: "DEV-2026-0010",
    projectCode: "CK",
    claimType: "Change of Scope",
    status: "Verified and Closed",
    subject: "Extra shifting of utilities and street lighting",
    priority: "Medium",
    raisedBy: "NWPPL",
    raisedAgainst: "NHAI",
    claimedCrore: 32,
    approvedCrore: 25,
    settledCrore: 20,
    ageingDays: 142,
    closed: true,
  },
  {
    number: "DEV-2026-0011",
    projectCode: "HHC",
    claimType: "Toll Revenue",
    status: "Active/Open",
    subject: "Toll collection loss during plaza maintenance",
    priority: "High",
    raisedBy: "NHIT",
    raisedAgainst: "NHAI RO",
    claimedCrore: 22,
    approvedCrore: 18,
    settledCrore: 12,
    ageingDays: 8,
    closed: false,
  },
  {
    number: "DEV-2026-0012",
    projectCode: "KP",
    claimType: "Professional Tax",
    status: "Rejected/Closed",
    subject: "Professional tax refund request",
    priority: "Low",
    raisedBy: "NEPPL",
    raisedAgainst: "NHIT",
    claimedCrore: 0.75,
    approvedCrore: 0,
    settledCrore: 0,
    rejected: true,
    ageingDays: 210,
    closed: true,
  },
  {
    number: "DEV-2026-0013",
    projectCode: "APA",
    claimType: "Vendor Claim",
    status: "Awaiting Response",
    subject: "Long-lead equipment idle-time compensation",
    priority: "High",
    raisedBy: "Contractors",
    raisedAgainst: "NHAI RO",
    claimedCrore: 6.75,
    approvedCrore: 4,
    settledCrore: 2,
    ageingDays: 154,
    closed: false,
  },
  {
    number: "DEV-2026-0014",
    projectCode: "RKJL",
    claimType: "GST",
    status: "Settled/Closed",
    subject: "GST credit adjustment on completion payment",
    priority: "Low",
    raisedBy: "NHIT",
    raisedAgainst: "NHAI",
    claimedCrore: 2.25,
    approvedCrore: 1.5,
    settledCrore: 1.5,
    ageingDays: 38,
    closed: true,
  },
  {
    number: "DEV-2026-0015",
    projectCode: "BW",
    claimType: "Risk and Cause",
    status: "Completion Submitted",
    subject: "Slope protection and rockfall mitigation",
    priority: "High",
    raisedBy: "Independent Engineer (IE)",
    raisedAgainst: "NHAI",
    claimedCrore: 20,
    approvedCrore: 12,
    settledCrore: 9,
    ageingDays: 62,
    closed: false,
  },
] as const;

function dateDaysAgo(days: number) {
  const date = new Date();
  date.setHours(12, 0, 0, 0);
  date.setDate(date.getDate() - days);
  return date;
}

function rupeesFromCrore(crore: number) {
  return BigInt(Math.round(crore * 10_000_000));
}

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

  const fixtureUser = await db.user.findFirst({
    where: { isActive: true },
  });
  if (!fixtureUser) {
    throw new Error(
      "No user exists. Run the database seed before adding matter fixtures.",
    );
  }

  const [projects, availableClaimTypes, statuses, fixtureParties] =
    await Promise.all([
      db.project.findMany({ where: { isActive: true } }),
      db.claimType.findMany({ where: { isActive: true } }),
      db.status.findMany({ where: { isActive: true } }),
      db.party.findMany({ where: { isActive: true } }),
    ]);

  for (const fixture of matterFixtures) {
    const project = projects.find(
      (candidate) => candidate.code === fixture.projectCode,
    );
    const claimType = availableClaimTypes.find(
      (candidate) => candidate.name === fixture.claimType,
    );
    const status =
      statuses.find((candidate) => candidate.name === fixture.status) ??
      statuses.find(
        (candidate) =>
          candidate.category === (fixture.closed ? "CLOSED" : "OPEN"),
      );
    const raisedBy = fixtureParties.find(
      (candidate) => candidate.name === fixture.raisedBy,
    );
    const raisedAgainst = fixtureParties.find(
      (candidate) => candidate.name === fixture.raisedAgainst,
    );

    if (!project || !claimType || !status || !raisedBy || !raisedAgainst) {
      throw new Error(
        `Missing reference data for fixture ${fixture.number}. Run db:seed before dev:fixtures.`,
      );
    }

    const claimed = rupeesFromCrore(fixture.claimedCrore);
    const approved = rupeesFromCrore(fixture.approvedCrore);
    const settled = rupeesFromCrore(fixture.settledCrore);
    const rejected = "rejected" in fixture && fixture.rejected ? claimed : 0n;
    const ageingStartDate = dateDaysAgo(fixture.ageingDays);
    const createdAt = dateDaysAgo(
      Math.max(fixture.ageingDays + 2, fixture.ageingDays),
    );
    const closedAt = fixture.closed
      ? dateDaysAgo(7 + (fixture.ageingDays % 5) * 6)
      : null;
    const matterData = {
      projectId: project.id,
      entityId: project.entityId,
      claimTypeId: claimType.id,
      subject: fixture.subject,
      description:
        "description" in fixture ? fixture.description : fixture.subject,
      remarks: "Local development fixture for dashboard and register testing.",
      priority: fixture.priority,
      raisedById: raisedBy.id,
      raisedAgainstId: raisedAgainst.id,
      ownerUserId: fixtureUser.id,
      hoHandlerUserId: fixtureUser.id,
      dueDate: fixture.closed ? null : dateDaysAgo(-21),
      statusId: status.id,
      ageingStartDate,
      closedAt,
      initialClaimedAmount: claimed,
      currentClaimedAmount: claimed,
      approvedAmount: approved,
      rejectedAmount: rejected,
      settledAmount: settled,
      createdBy: fixtureUser.id,
      updatedBy: fixtureUser.id,
      createdAt,
      updatedAt: new Date(),
    };

    await db.matter.upsert({
      where: { number: fixture.number },
      create: { number: fixture.number, ...matterData },
      // The Phase 4 trigger makes the initial amount immutable after creation.
      update: { ...matterData, initialClaimedAmount: undefined },
    });
  }

  console.log(
    `Dev fixtures are in place, including ${matterFixtures.length} matters.`,
  );
}

try {
  await main();
} finally {
  await db.$disconnect();
}
