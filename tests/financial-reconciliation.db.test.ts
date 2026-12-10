import { randomUUID } from "node:crypto";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vitest";
import type { RoleKey } from "@/generated/prisma/client";
import type { CurrentUser } from "@/lib/auth";
import { getDashboardData } from "@/lib/analytics";
import { balanceClaimed, outstandingAmount } from "@/lib/financials";
import {
  emptyMatterFilters,
  exportParams,
  type MatterFilterState,
} from "@/lib/matter-filters";
import {
  listRegisterMatters,
  type RegisterResult,
  type RegisterRow,
} from "@/lib/matters";
import { db } from "./support/test-db";

/**
 * Database-level reconciliation for AC-07. Every number below is committed to
 * an isolated test database, then read back through the production dashboard,
 * register and export paths. The export route receives the same scoped user as
 * the other two surfaces, so a scoped deny is proven on all three at once.
 */

const actor = vi.hoisted(() => ({ user: null as CurrentUser | null }));
vi.mock("@/lib/auth", () => ({
  requireUser: async () => actor.user,
}));
vi.mock("@/lib/audit", () => ({
  logAudit: async () => undefined,
}));

const suffix = randomUUID();
const matterIds: string[] = [];
const correspondenceIds: string[] = [];
const userIds: string[] = [];
const partyIds: string[] = [];
const statusIds: string[] = [];
const claimTypeIds: string[] = [];
const projectIds: string[] = [];
const entityIds: string[] = [];

let roleId = "";
let createdRole = false;
let openStatusId = "";
let closedStatusId = "";
let claimTypeAId = "";
let claimTypeBId = "";
let entityAId = "";
let entityBId = "";
let projectA1Id = "";
let projectB1Id = "";
let partyAId = "";
let partyBId = "";
let allUserId = "";
let deniedUserId = "";
let ownerAId = "";
let ownerBId = "";
let allUser: CurrentUser;
let deniedUser: CurrentUser;

const scopedGrants = (
  allowProjectIds: string[],
  denyProjectId: string,
): CurrentUser["scopeGrants"] => [
  ...allowProjectIds.map((projectId): CurrentUser["scopeGrants"][number] => ({
    effect: "ALLOW",
    entityId: null,
    projectId,
    claimTypeId: null,
    actions: ["view", "export"],
  })),
  {
    effect: "DENY",
    entityId: null,
    projectId: denyProjectId,
    claimTypeId: null,
    actions: ["view", "export"],
  },
];

function userObject(
  id: string,
  username: string,
  displayName: string,
  grants: CurrentUser["scopeGrants"],
): CurrentUser {
  return {
    id,
    username,
    displayName,
    email: null,
    authSource: "LOCAL",
    mustChangePassword: false,
    role: {
      id: roleId,
      key: "HO_USER" as RoleKey,
      name: "HO User",
      permissions: [{ action: "view" }, { action: "export" }],
    },
    departmentId: null,
    customRoleId: null,
    scopeGrants: grants,
  };
}

async function createMatter(input: {
  number: string;
  entityId: string;
  projectId: string;
  claimTypeId: string;
  statusId: string;
  ownerUserId: string;
  hoHandlerUserId: string;
  createdAt: string;
  claimed: bigint;
  approved: bigint;
  rejected?: bigint;
  settled: bigint;
  closedAt?: Date;
}) {
  const matter = await db.matter.create({
    data: {
      number: input.number,
      entityId: input.entityId,
      projectId: input.projectId,
      claimTypeId: input.claimTypeId,
      subject: `Reconciliation ${input.number}`,
      priority: "Medium",
      raisedById: partyAId,
      raisedAgainstId: partyBId,
      ownerUserId: input.ownerUserId,
      hoHandlerUserId: input.hoHandlerUserId,
      statusId: input.statusId,
      ageingStartDate: new Date(input.createdAt),
      initialClaimedAmount: input.claimed,
      currentClaimedAmount: input.claimed,
      approvedAmount: input.approved,
      rejectedAmount: input.rejected ?? 0n,
      settledAmount: input.settled,
      createdBy: allUserId,
      updatedBy: allUserId,
      createdAt: new Date(input.createdAt),
      ...(input.closedAt ? { closedAt: input.closedAt } : {}),
    },
  });
  matterIds.push(matter.id);
  return matter;
}

async function addLetter(
  matterId: string,
  referenceNo: string,
  letterDate: string,
) {
  const letter = await db.correspondence.create({
    data: {
      matterId,
      direction: "INCOMING",
      referenceNo,
      letterDate: new Date(`${letterDate}T00:00:00.000Z`),
      receivedSentDate: new Date(`${letterDate}T00:00:00.000Z`),
      fromPartyId: partyAId,
      toPartyId: partyBId,
      subject: `Letter ${referenceNo}`,
      createdBy: allUserId,
    },
  });
  correspondenceIds.push(letter.id);
  await db.matter.update({
    where: { id: matterId },
    data: { latestCorrespondenceId: letter.id },
  });
  return letter;
}

function registerResult(
  user: CurrentUser,
  patch: Partial<MatterFilterState> = {},
) {
  return listRegisterMatters(user, { ...emptyMatterFilters(), ...patch });
}

function totals(result: RegisterResult) {
  const sum = (field: keyof RegisterRow) =>
    result.rows.reduce(
      (total, row) => total + BigInt(String(row[field] ?? "0")),
      0n,
    );
  const approved = sum("approvedAmount");
  const rejected = sum("rejectedAmount");
  const settled = sum("settledAmount");
  return {
    count: result.total,
    ids: result.rows.map((row) => row.id).sort(),
    claimed: sum("currentClaimedAmount"),
    approved,
    rejected,
    settled,
    outstanding: approved - settled,
  };
}

function byId<T extends { id: string }>(items: readonly T[], id: string): T {
  const item = items.find((candidate) => candidate.id === id);
  if (!item) throw new Error(`Missing reconciliation fixture ${id}.`);
  return item;
}

/** CSV fixture values contain no commas, quotes or newlines. */
function parseCsv(text: string): Record<string, string>[] {
  const lines = text
    .replace(/^\uFEFF/, "")
    .trimEnd()
    .split("\r\n");
  const headers = lines[0].split(",");
  return lines.slice(1).map((line) => {
    const cells = line.split(",");
    return Object.fromEntries(
      headers.map((header, index) => [header, cells[index] ?? ""]),
    );
  });
}

function rupees(value: string | undefined): bigint {
  return BigInt((value ?? "").replace(/^'/, "") || "0");
}

async function exportResult(filters: MatterFilterState) {
  const { GET } = await import("@/app/api/export/route");
  const url = new URL(
    `http://localhost/api/export?format=csv&raw=1&${exportParams(filters).toString()}`,
  );
  const response = await GET({ nextUrl: url } as never);
  expect(response.status).toBe(200);
  expect(response.headers.get("X-Export-Truncated")).toBe("false");
  const records = parseCsv(await response.text());
  return {
    response,
    records,
    ids: records.map((record) => record["Claim id"] ?? "").sort(),
    claimed: records.reduce(
      (total, record) => total + rupees(record["Claimed (INR)"]),
      0n,
    ),
    approved: records.reduce(
      (total, record) => total + rupees(record["Approved (INR)"]),
      0n,
    ),
    rejected: records.reduce(
      (total, record) => total + rupees(record["Rejected (INR)"]),
      0n,
    ),
    settled: records.reduce(
      (total, record) => total + rupees(record["Settled (INR)"]),
      0n,
    ),
    outstanding: records.reduce(
      (total, record) => total + rupees(record["Outstanding (INR)"]),
      0n,
    ),
  };
}

beforeAll(async () => {
  // Reuse the canonical HO role when the test database already has it, and
  // remove a role created here so this suite leaves no shared fixture behind.
  const existingRole = await db.role.findUnique({
    where: { key: "HO_USER" },
  });
  const role =
    existingRole ??
    (await db.role.create({
      data: { key: "HO_USER", name: "HO User" },
    }));
  roleId = role.id;
  createdRole = existingRole === null;

  const entityA = await db.entity.create({
    data: { code: `FIN-ENTITY-A-${suffix}`, name: "Entity A" },
  });
  const entityB = await db.entity.create({
    data: { code: `FIN-ENTITY-B-${suffix}`, name: "Entity B" },
  });
  entityAId = entityA.id;
  entityBId = entityB.id;
  entityIds.push(entityA.id, entityB.id);

  const projectA1 = await db.project.create({
    data: {
      entityId: entityA.id,
      code: `FIN-A1-${suffix}`,
      name: "Project A1",
    },
  });
  const projectB1 = await db.project.create({
    data: {
      entityId: entityB.id,
      code: `FIN-B1-${suffix}`,
      name: "Project B1",
    },
  });
  projectA1Id = projectA1.id;
  projectB1Id = projectB1.id;
  projectIds.push(projectA1.id, projectB1.id);

  const claimTypeA = await db.claimType.create({
    data: { code: `FIN-TYPE-A-${suffix}`, name: "Type A" },
  });
  const claimTypeB = await db.claimType.create({
    data: { code: `FIN-TYPE-B-${suffix}`, name: "Type B" },
  });
  claimTypeAId = claimTypeA.id;
  claimTypeBId = claimTypeB.id;
  claimTypeIds.push(claimTypeA.id, claimTypeB.id);

  const openStatus = await db.status.create({
    data: { name: `Open-${suffix}`, category: "OPEN", isInitial: true },
  });
  const closedStatus = await db.status.create({
    data: { name: `Closed-${suffix}`, category: "CLOSED" },
  });
  openStatusId = openStatus.id;
  closedStatusId = closedStatus.id;
  statusIds.push(openStatus.id, closedStatus.id);

  const partyA = await db.party.create({
    data: { name: `Party A ${suffix}`, kind: "SPV" },
  });
  const partyB = await db.party.create({
    data: { name: `Party B ${suffix}`, kind: "NHAI" },
  });
  partyAId = partyA.id;
  partyBId = partyB.id;
  partyIds.push(partyA.id, partyB.id);

  const allUserRow = await db.user.create({
    data: {
      username: `fin-all-${suffix}`,
      displayName: "Reconciliation viewer",
      passwordHash: "fixture-only-not-a-password-hash",
      roleId,
    },
  });
  const deniedUserRow = await db.user.create({
    data: {
      username: `fin-denied-${suffix}`,
      displayName: "Reconciliation denied viewer",
      passwordHash: "fixture-only-not-a-password-hash",
      roleId,
    },
  });
  const ownerARow = await db.user.create({
    data: {
      username: `fin-owner-a-${suffix}`,
      displayName: "Owner A",
      passwordHash: "fixture-only-not-a-password-hash",
      roleId,
    },
  });
  const ownerBRow = await db.user.create({
    data: {
      username: `fin-owner-b-${suffix}`,
      displayName: "Owner B",
      passwordHash: "fixture-only-not-a-password-hash",
      roleId,
    },
  });
  allUserId = allUserRow.id;
  deniedUserId = deniedUserRow.id;
  ownerAId = ownerARow.id;
  ownerBId = ownerBRow.id;
  userIds.push(allUserRow.id, deniedUserRow.id, ownerARow.id, ownerBRow.id);

  await db.userScopeGrant.createMany({
    data: [
      {
        userId: allUserId,
        effect: "ALLOW",
        projectId: projectA1Id,
        actions: ["view", "export"],
      },
      {
        userId: allUserId,
        effect: "ALLOW",
        projectId: projectB1Id,
        actions: ["view", "export"],
      },
      {
        userId: deniedUserId,
        effect: "ALLOW",
        projectId: projectA1Id,
        actions: ["view", "export"],
      },
      {
        userId: deniedUserId,
        effect: "ALLOW",
        projectId: projectB1Id,
        actions: ["view", "export"],
      },
      {
        userId: deniedUserId,
        effect: "DENY",
        projectId: projectB1Id,
        actions: ["view", "export"],
      },
    ],
  });

  allUser = userObject(allUserId, "fin-all", "Reconciliation viewer", [
    {
      effect: "ALLOW",
      entityId: null,
      projectId: projectA1Id,
      claimTypeId: null,
      actions: ["view", "export"],
    },
    {
      effect: "ALLOW",
      entityId: null,
      projectId: projectB1Id,
      claimTypeId: null,
      actions: ["view", "export"],
    },
  ]);
  deniedUser = userObject(
    deniedUserId,
    "fin-denied",
    "Reconciliation denied viewer",
    scopedGrants([projectA1Id, projectB1Id], projectB1Id),
  );

  const matter1 = await createMatter({
    number: `FIN-M1-${suffix}`,
    entityId: entityAId,
    projectId: projectA1Id,
    claimTypeId: claimTypeAId,
    statusId: openStatusId,
    ownerUserId: ownerAId,
    hoHandlerUserId: allUserId,
    createdAt: "2026-05-01T00:00:00.000Z",
    claimed: 100n,
    approved: 60n,
    rejected: 10n,
    settled: 20n,
  });
  const matter2 = await createMatter({
    number: `FIN-M2-${suffix}`,
    entityId: entityBId,
    projectId: projectB1Id,
    claimTypeId: claimTypeBId,
    statusId: closedStatusId,
    ownerUserId: ownerBId,
    hoHandlerUserId: allUserId,
    createdAt: "2026-04-10T00:00:00.000Z",
    claimed: 50n,
    approved: 0n,
    settled: 0n,
    closedAt: new Date("2026-04-20T00:00:00.000Z"),
  });
  const matter3 = await createMatter({
    number: `FIN-M3-${suffix}`,
    entityId: entityAId,
    projectId: projectA1Id,
    claimTypeId: claimTypeAId,
    statusId: openStatusId,
    ownerUserId: ownerAId,
    hoHandlerUserId: allUserId,
    createdAt: "2026-03-01T00:00:00.000Z",
    claimed: 25n,
    approved: 0n,
    settled: 5n,
  });

  await addLetter(matter1.id, `L1-${suffix}`, "2025-12-15");
  await addLetter(matter3.id, `L3-${suffix}`, "2026-04-02");

  expect([matter1.id, matter2.id, matter3.id].sort()).toEqual(
    [...matterIds].sort(),
  );
});

beforeEach(() => {
  actor.user = allUser;
});

afterAll(async () => {
  actor.user = null;
  await db.matter.updateMany({
    where: { id: { in: matterIds } },
    data: { latestCorrespondenceId: null },
  });
  await db.correspondence.deleteMany({
    where: { id: { in: correspondenceIds } },
  });
  await db.matter.deleteMany({ where: { id: { in: matterIds } } });
  await db.userScopeGrant.deleteMany({ where: { userId: { in: userIds } } });
  await db.user.deleteMany({ where: { id: { in: userIds } } });
  if (createdRole) await db.role.delete({ where: { id: roleId } });
  await db.party.deleteMany({ where: { id: { in: partyIds } } });
  await db.status.deleteMany({ where: { id: { in: statusIds } } });
  await db.claimType.deleteMany({ where: { id: { in: claimTypeIds } } });
  await db.project.deleteMany({ where: { id: { in: projectIds } } });
  await db.entity.deleteMany({ where: { id: { in: entityIds } } });
  await db.$disconnect();
});

describe("financial reconciliation", () => {
  test("dashboard financial and status totals use approved less settled", async () => {
    const data = await getDashboardData(allUser);

    expect(data.total).toBe(3);
    expect(data.openCount).toBe(2);
    expect(data.closedCount).toBe(1);
    expect(data.financials).toMatchObject({
      claimed: "175",
      approved: "60",
      rejected: "10",
      settled: "25",
      outstanding: "35",
    });

    expect(byId(data.countsByStatus, openStatusId)).toMatchObject({
      category: "OPEN",
      count: 2,
    });
    expect(byId(data.countsByStatus, closedStatusId)).toMatchObject({
      category: "CLOSED",
      count: 1,
    });

    const openDistribution = byId(data.distributions.status, openStatusId);
    const closedDistribution = byId(data.distributions.status, closedStatusId);
    expect(openDistribution).toMatchObject({ count: 2, amount: "125" });
    expect(closedDistribution).toMatchObject({ count: 1, amount: "50" });
  });

  test("dashboard financial-year buckets use the latest letter before createdAt", async () => {
    const data = await getDashboardData(allUser);
    const fy2025 = byId(data.distributions.financialYear, "FY2025-26");
    const fy2026 = byId(data.distributions.financialYear, "FY2026-27");

    expect(fy2025).toMatchObject({ count: 1, amount: "100" });
    expect(fy2026).toMatchObject({ count: 2, amount: "75" });
  });

  test("register totals reconcile with every dashboard tile filter", async () => {
    const data = await getDashboardData(allUser);

    const all = totals(await registerResult(allUser));
    expect(all).toMatchObject({
      count: 3,
      claimed: 175n,
      approved: 60n,
      rejected: 10n,
      settled: 25n,
      outstanding: 35n,
    });
    expect(all.claimed.toString()).toBe(data.financials.claimed);
    expect(all.approved.toString()).toBe(data.financials.approved);
    expect(all.rejected.toString()).toBe(data.financials.rejected);
    expect(all.settled.toString()).toBe(data.financials.settled);

    const approved = totals(
      await registerResult(allUser, { approvedOnly: true }),
    );
    expect(approved).toMatchObject({
      count: 1,
      claimed: 100n,
      approved: 60n,
      rejected: 10n,
      settled: 20n,
    });
    expect(approved.approved.toString()).toBe(data.financials.approved);

    const settled = totals(
      await registerResult(allUser, { settledOnly: true }),
    );
    expect(settled).toMatchObject({
      count: 2,
      claimed: 125n,
      approved: 60n,
      rejected: 10n,
      settled: 25n,
    });
    expect(settled.settled.toString()).toBe(data.financials.settled);

    const open = totals(await registerResult(allUser, { openOnly: true }));
    const openTile = byId(data.distributions.status, openStatusId);
    expect(open).toMatchObject({
      count: data.openCount,
      claimed: BigInt(openTile.amount),
      approved: 60n,
      rejected: 10n,
      settled: 25n,
    });

    const closed = totals(
      await registerResult(allUser, { statusCategory: "CLOSED" }),
    );
    const closedTile = byId(data.distributions.status, closedStatusId);
    expect(closed).toMatchObject({
      count: data.closedCount,
      claimed: BigInt(closedTile.amount),
      approved: 0n,
      settled: 0n,
    });

    const entityA = totals(
      await registerResult(allUser, { entityIds: [entityAId] }),
    );
    const entityATile = byId(data.distributions.entity, entityAId);
    expect(entityA).toMatchObject({
      count: entityATile.count,
      claimed: BigInt(entityATile.amount),
    });

    const projectA1 = totals(
      await registerResult(allUser, { projectIds: [projectA1Id] }),
    );
    const projectA1Tile = byId(data.distributions.project, projectA1Id);
    expect(projectA1).toMatchObject({
      count: projectA1Tile.count,
      claimed: BigInt(projectA1Tile.amount),
    });

    const typeA = totals(
      await registerResult(allUser, { claimTypeIds: [claimTypeAId] }),
    );
    const typeATile = byId(data.distributions.claimType, claimTypeAId);
    expect(typeA).toMatchObject({
      count: typeATile.count,
      claimed: BigInt(typeATile.amount),
    });

    const fy2025 = totals(
      await registerResult(allUser, { financialYear: "FY2025-26" }),
    );
    const fy2025Tile = byId(data.distributions.financialYear, "FY2025-26");
    expect(fy2025).toMatchObject({
      count: fy2025Tile.count,
      claimed: BigInt(fy2025Tile.amount),
    });
    expect(fy2025.ids).toEqual([matterIds[0]]);

    const fy2026 = totals(
      await registerResult(allUser, { financialYear: "FY2026-27" }),
    );
    const fy2026Tile = byId(data.distributions.financialYear, "FY2026-27");
    expect(fy2026).toMatchObject({
      count: fy2026Tile.count,
      claimed: BigInt(fy2026Tile.amount),
    });
    expect(fy2026.ids).toEqual([matterIds[1], matterIds[2]].sort());
  });

  test("export row count and exact rupee amounts equal the register for every tile filter", async () => {
    const filters: { name: string; patch: Partial<MatterFilterState> }[] = [
      { name: "no filter", patch: {} },
      { name: "approved only", patch: { approvedOnly: true } },
      { name: "settled only", patch: { settledOnly: true } },
      { name: "open only", patch: { openOnly: true } },
      { name: "closed category", patch: { statusCategory: "CLOSED" } },
      { name: "entity", patch: { entityIds: [entityAId] } },
      { name: "project", patch: { projectIds: [projectA1Id] } },
      { name: "claim type", patch: { claimTypeIds: [claimTypeAId] } },
      { name: "FY2025-26", patch: { financialYear: "FY2025-26" } },
      { name: "FY2026-27", patch: { financialYear: "FY2026-27" } },
    ];

    for (const { name, patch } of filters) {
      const state: MatterFilterState = { ...emptyMatterFilters(), ...patch };
      const registerRowsResult = await registerResult(allUser, patch);
      const register = totals(registerRowsResult);
      const exported = await exportResult(state);

      expect(register.count, name).toBe(register.ids.length);
      expect(exported.response.headers.get("X-Export-Row-Count"), name).toBe(
        String(register.count),
      );
      expect(exported.ids, name).toEqual(register.ids);
      expect(exported.claimed, name).toBe(register.claimed);
      expect(exported.approved, name).toBe(register.approved);
      expect(exported.rejected, name).toBe(register.rejected);
      expect(exported.settled, name).toBe(register.settled);
      expect(exported.outstanding, name).toBe(register.outstanding);

      for (const row of registerRowsResult.rows) {
        const record = exported.records.find(
          (candidate) => candidate["Claim id"] === row.id,
        );
        expect(record, `${name}: ${row.id}`).toBeDefined();
        expect(rupees(record?.["Claimed (INR)"]), `${name}: ${row.id}`).toBe(
          BigInt(row.currentClaimedAmount),
        );
        expect(rupees(record?.["Approved (INR)"]), `${name}: ${row.id}`).toBe(
          BigInt(row.approvedAmount),
        );
        expect(rupees(record?.["Rejected (INR)"]), `${name}: ${row.id}`).toBe(
          BigInt(row.rejectedAmount),
        );
        expect(rupees(record?.["Settled (INR)"]), `${name}: ${row.id}`).toBe(
          BigInt(row.settledAmount),
        );
        expect(
          rupees(record?.["Outstanding (INR)"]),
          `${name}: ${row.id}`,
        ).toBe(BigInt(row.approvedAmount) - BigInt(row.settledAmount));
      }
    }
  });

  test("keeps per-matter outstanding and balance exact, including a negative outstanding", async () => {
    const result = await registerResult(allUser);
    const matter1 = byId(result.rows, matterIds[0]);
    const matter2 = byId(result.rows, matterIds[1]);
    const matter3 = byId(result.rows, matterIds[2]);

    expect(
      outstandingAmount(
        BigInt(matter1.approvedAmount),
        BigInt(matter1.settledAmount),
      ),
    ).toBe(40n);
    expect(
      balanceClaimed(
        BigInt(matter1.currentClaimedAmount),
        BigInt(matter1.settledAmount),
      ),
    ).toBe(80n);
    expect(
      outstandingAmount(
        BigInt(matter2.approvedAmount),
        BigInt(matter2.settledAmount),
      ),
    ).toBe(0n);
    expect(
      outstandingAmount(
        BigInt(matter3.approvedAmount),
        BigInt(matter3.settledAmount),
      ),
    ).toBe(-5n);
    expect(
      balanceClaimed(
        BigInt(matter3.currentClaimedAmount),
        BigInt(matter3.settledAmount),
      ),
    ).toBe(20n);
  });

  test("a scoped deny removes the project rows from dashboard, register and export", async () => {
    actor.user = deniedUser;

    const data = await getDashboardData(deniedUser);
    expect(data.total).toBe(2);
    expect(data.openCount).toBe(2);
    expect(data.closedCount).toBe(0);
    expect(data.financials).toMatchObject({
      claimed: "125",
      approved: "60",
      settled: "25",
      outstanding: "35",
    });
    expect(byId(data.distributions.entity, entityAId)).toMatchObject({
      count: 2,
      amount: "125",
    });
    expect(
      data.distributions.entity.some((item) => item.id === entityBId),
    ).toBe(false);
    expect(
      data.distributions.project.some((item) => item.id === projectB1Id),
    ).toBe(false);

    const register = await registerResult(deniedUser);
    expect(register.total).toBe(2);
    expect(register.rows.map((row) => row.id).sort()).toEqual(
      [matterIds[0], matterIds[2]].sort(),
    );

    const exported = await exportResult(emptyMatterFilters());
    expect(exported.response.headers.get("X-Export-Row-Count")).toBe("2");
    expect(exported.ids).toEqual([matterIds[0], matterIds[2]].sort());
    expect(exported.claimed).toBe(125n);
    expect(exported.approved).toBe(60n);
    expect(exported.rejected).toBe(10n);
    expect(exported.settled).toBe(25n);
    expect(exported.outstanding).toBe(35n);
  });
});
