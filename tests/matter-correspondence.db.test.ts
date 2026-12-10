import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, test } from "vitest";
import type { CurrentUser } from "@/lib/auth";
import { getMatterDetail, listMatterCorrespondence } from "@/lib/matters";
import {
  DEFAULT_CORRESPONDENCE_FILTERS,
  parseCorrespondenceFilters,
  type CorrespondenceFilters,
} from "@/lib/correspondence-filters";
import { db } from "./support/test-db";

const created = {
  entities: [] as string[],
  projects: [] as string[],
  parties: [] as string[],
  statuses: [] as string[],
  claimTypes: [] as string[],
  users: [] as string[],
  matters: [] as string[],
  correspondence: [] as string[],
};

let matterId = "";
let otherMatterId = "";
let createdRole = false;
let user: CurrentUser;

function filters(patch: Partial<CorrespondenceFilters>): CorrespondenceFilters {
  return { ...DEFAULT_CORRESPONDENCE_FILTERS, ...patch };
}

async function cleanup() {
  if (created.correspondence.length > 0) {
    await db.correspondence.deleteMany({
      where: { id: { in: created.correspondence } },
    });
  }
  if (created.matters.length > 0) {
    await db.matter.deleteMany({ where: { id: { in: created.matters } } });
  }
  if (created.users.length > 0) {
    await db.user.deleteMany({ where: { id: { in: created.users } } });
  }
  if (created.parties.length > 0) {
    await db.party.deleteMany({ where: { id: { in: created.parties } } });
  }
  if (created.statuses.length > 0) {
    await db.status.deleteMany({ where: { id: { in: created.statuses } } });
  }
  if (created.claimTypes.length > 0) {
    await db.claimType.deleteMany({
      where: { id: { in: created.claimTypes } },
    });
  }
  if (createdRole) {
    await db.role.delete({ where: { key: "PROJECT_MANAGER" } });
  }
  if (created.projects.length > 0) {
    await db.project.deleteMany({ where: { id: { in: created.projects } } });
  }
  if (created.entities.length > 0) {
    await db.entity.deleteMany({ where: { id: { in: created.entities } } });
  }
}

beforeAll(async () => {
  const suffix = randomUUID();
  const entity = await db.entity.create({
    data: { code: `CF-${suffix}`, name: "Correspondence filters entity" },
  });
  created.entities.push(entity.id);
  const otherEntity = await db.entity.create({
    data: { code: `CF-OTHER-${suffix}`, name: "Out of scope entity" },
  });
  created.entities.push(otherEntity.id);

  const project = await db.project.create({
    data: {
      code: `CF-P-${suffix}`,
      name: "Correspondence filters project",
      entityId: entity.id,
    },
  });
  created.projects.push(project.id);
  const otherProject = await db.project.create({
    data: {
      code: `CF-O-${suffix}`,
      name: "Out of scope project",
      entityId: otherEntity.id,
    },
  });
  created.projects.push(otherProject.id);

  const claimType = await db.claimType.create({
    data: { code: `CF-TYPE-${suffix}`, name: `CF claim type ${suffix}` },
  });
  created.claimTypes.push(claimType.id);
  const status = await db.status.create({
    data: { name: `CF-STATUS-${suffix}`, category: "OPEN", isInitial: true },
  });
  created.statuses.push(status.id);

  const existingRole = await db.role.findUnique({
    where: { key: "PROJECT_MANAGER" },
  });
  const role =
    existingRole ??
    (await db.role.create({
      data: { key: "PROJECT_MANAGER", name: "Project manager" },
    }));
  createdRole = existingRole === null;
  const dbUser = await db.user.create({
    data: {
      username: `cf-${suffix}`,
      displayName: "Correspondence filter tester",
      passwordHash: "fixture-only-not-a-password-hash",
      roleId: role.id,
    },
  });
  created.users.push(dbUser.id);

  user = {
    id: dbUser.id,
    username: dbUser.username,
    displayName: dbUser.displayName,
    email: null,
    authSource: "LOCAL",
    mustChangePassword: false,
    role: {
      id: role.id,
      key: "PROJECT_MANAGER",
      name: role.name,
      permissions: [{ action: "view" }],
    },
    scopeGrants: [
      {
        effect: "ALLOW",
        entityId: null,
        projectId: project.id,
        claimTypeId: null,
        actions: ["view"],
      },
    ],
  };

  const from = await db.party.create({
    data: { name: `CF sender ${suffix}`, kind: "SPV" },
  });
  const middle = await db.party.create({
    data: { name: `CF middle ${suffix}`, kind: "NHAI" },
  });
  const to = await db.party.create({
    data: { name: `CF recipient ${suffix}`, kind: "NHAI" },
  });
  created.parties.push(from.id, middle.id, to.id);

  const matterData = {
    projectId: project.id,
    entityId: entity.id,
    claimTypeId: claimType.id,
    subject: "Correspondence filter matter",
    raisedById: from.id,
    raisedAgainstId: to.id,
    statusId: status.id,
    ageingStartDate: new Date("2026-01-01T00:00:00.000Z"),
    initialClaimedAmount: 100n,
    currentClaimedAmount: 100n,
    createdBy: dbUser.id,
    updatedBy: dbUser.id,
  };
  const matter = await db.matter.create({
    data: { ...matterData, number: `CF-1-${suffix}` },
  });
  created.matters.push(matter.id);
  matterId = matter.id;

  const otherMatter = await db.matter.create({
    data: {
      ...matterData,
      number: `CF-2-${suffix}`,
      entityId: otherEntity.id,
      projectId: otherProject.id,
    },
  });
  created.matters.push(otherMatter.id);
  otherMatterId = otherMatter.id;

  const letters = await Promise.all([
    db.correspondence.create({
      data: {
        matterId: matter.id,
        direction: "INCOMING",
        referenceNo: `REF-ALPHA-ROAD-${suffix}`,
        letterDate: new Date("2026-01-10T00:00:00.000Z"),
        receivedSentDate: new Date("2026-01-11T00:00:00.000Z"),
        fromPartyId: from.id,
        toPartyId: middle.id,
        subject: "Subject one",
        summary: "Summary one",
        remarks: "Remarks one",
        statedAmount: 100n,
        createdBy: dbUser.id,
      },
    }),
    db.correspondence.create({
      data: {
        matterId: matter.id,
        direction: "OUTGOING",
        referenceNo: `REF-BETA-${suffix}`,
        letterDate: new Date("2026-02-15T00:00:00.000Z"),
        receivedSentDate: new Date("2026-02-16T00:00:00.000Z"),
        fromPartyId: middle.id,
        toPartyId: to.id,
        subject: "Subject bridge",
        summary: "Summary two",
        remarks: "Remarks two",
        statedAmount: 200n,
        createdBy: dbUser.id,
      },
    }),
    db.correspondence.create({
      data: {
        matterId: matter.id,
        direction: "INCOMING",
        referenceNo: `REF-GAMMA-${suffix}`,
        letterDate: new Date("2026-03-20T00:00:00.000Z"),
        receivedSentDate: new Date("2026-03-21T00:00:00.000Z"),
        fromPartyId: from.id,
        toPartyId: to.id,
        subject: "Subject three",
        summary: "Summary culvert",
        remarks: "Remarks three",
        statedAmount: null,
        createdBy: dbUser.id,
      },
    }),
    db.correspondence.create({
      data: {
        matterId: otherMatter.id,
        direction: "INCOMING",
        referenceNo: `REF-ALPHA-ROAD-${suffix}`,
        letterDate: new Date("2026-01-10T00:00:00.000Z"),
        receivedSentDate: new Date("2026-01-11T00:00:00.000Z"),
        fromPartyId: from.id,
        toPartyId: middle.id,
        subject: "Subject one",
        summary: "Summary one",
        remarks: "Remarks one",
        statedAmount: 100n,
        createdBy: dbUser.id,
      },
    }),
  ]);
  created.correspondence.push(...letters.map((letter) => letter.id));
});

afterAll(async () => {
  await cleanup();
  await db.$disconnect();
});

test("q searches reference, subject, summary and remarks", async () => {
  const byReference = await listMatterCorrespondence(
    user,
    matterId,
    filters({ q: "road" }),
  );
  assert.deepEqual(
    byReference.rows.map((row) => row.letterDate.toISOString().slice(0, 10)),
    ["2026-01-10"],
  );

  const bySubject = await listMatterCorrespondence(
    user,
    matterId,
    filters({ q: "bridge" }),
  );
  assert.deepEqual(
    bySubject.rows.map((row) => row.letterDate.toISOString().slice(0, 10)),
    ["2026-02-15"],
  );

  const bySummary = await listMatterCorrespondence(
    user,
    matterId,
    filters({ q: "culvert" }),
  );
  assert.deepEqual(
    bySummary.rows.map((row) => row.letterDate.toISOString().slice(0, 10)),
    ["2026-03-20"],
  );

  const byRemarks = await listMatterCorrespondence(
    user,
    matterId,
    filters({ q: "remarks two" }),
  );
  assert.deepEqual(
    byRemarks.rows.map((row) => row.letterDate.toISOString().slice(0, 10)),
    ["2026-02-15"],
  );
});

test("direction, party and inclusive date filters use server-side queries", async () => {
  const outgoing = await listMatterCorrespondence(
    user,
    matterId,
    filters({ direction: "OUTGOING" }),
  );
  assert.equal(outgoing.total, 1);
  assert.equal(outgoing.rows[0]?.direction, "OUTGOING");

  const fromSender = await listMatterCorrespondence(
    user,
    matterId,
    filters({ fromPartyId: created.parties[0] }),
  );
  assert.deepEqual(
    fromSender.rows.map((row) => row.letterDate.toISOString().slice(0, 10)),
    ["2026-01-10", "2026-03-20"],
  );

  const toRecipient = await listMatterCorrespondence(
    user,
    matterId,
    filters({ toPartyId: created.parties[2] }),
  );
  assert.deepEqual(
    toRecipient.rows.map((row) => row.letterDate.toISOString().slice(0, 10)),
    ["2026-02-15", "2026-03-20"],
  );

  const inRange = await listMatterCorrespondence(
    user,
    matterId,
    filters({ dateFrom: "2026-02-01", dateTo: "2026-03-20" }),
  );
  assert.deepEqual(
    inRange.rows.map((row) => row.letterDate.toISOString().slice(0, 10)),
    ["2026-02-15", "2026-03-20"],
  );

  const beforeRange = await listMatterCorrespondence(
    user,
    matterId,
    filters({ dateTo: "2026-01-09" }),
  );
  assert.equal(beforeRange.total, 0);
});

test("party ids that are not UUIDs are dropped before the database query", async () => {
  const parsed = parseCorrespondenceFilters({
    cf_fromPartyId: "not-a-uuid",
    cf_toPartyId: "also-not-a-uuid",
  });
  const result = await listMatterCorrespondence(user, matterId, parsed);
  assert.equal(result.total, 3);

  const unknownParty = await listMatterCorrespondence(
    user,
    matterId,
    filters({ fromPartyId: "44444444-4444-4444-8444-444444444444" }),
  );
  assert.equal(unknownParty.total, 0);
});

test("sort direction changes the server order", async () => {
  const ascending = await listMatterCorrespondence(
    user,
    matterId,
    filters({ sort: "referenceNo", dir: "asc" }),
  );
  assert.deepEqual(
    ascending.rows.map((row) => row.referenceNo.split("-")[1]),
    ["ALPHA", "BETA", "GAMMA"],
  );

  const descending = await listMatterCorrespondence(
    user,
    matterId,
    filters({ sort: "referenceNo", dir: "desc" }),
  );
  assert.deepEqual(
    descending.rows.map((row) => row.referenceNo.split("-")[1]),
    ["GAMMA", "BETA", "ALPHA"],
  );
});

test("party options come from the full matter letter set", async () => {
  const result = await listMatterCorrespondence(
    user,
    matterId,
    filters({ q: "road" }),
  );

  assert.equal(result.total, 1);
  assert.deepEqual(
    result.fromParties.map((option) => option.value).sort(),
    [created.parties[0], created.parties[1]].sort(),
  );
  assert.deepEqual(
    result.toParties.map((option) => option.value).sort(),
    [created.parties[1], created.parties[2]].sort(),
  );
});

test("out-of-scope matters return no rows and no options", async () => {
  const result = await listMatterCorrespondence(
    user,
    otherMatterId,
    filters({ q: "road" }),
  );

  assert.deepEqual(result.rows, []);
  assert.equal(result.total, 0);
  assert.deepEqual(result.fromParties, []);
  assert.deepEqual(result.toParties, []);
});

test("filtering never changes the timeline letter set", async () => {
  const filtered = await listMatterCorrespondence(
    user,
    matterId,
    filters({ q: "road" }),
  );
  const detail = await getMatterDetail(user, matterId);

  assert.equal(filtered.total, 1);
  assert.equal(detail?.correspondence.length, 3);
});

test("URL parsing feeds the same filter contract as direct filters", async () => {
  const parsed = parseCorrespondenceFilters({
    cf_q: "bridge",
    cf_direction: "outgoing",
    cf_dateFrom: "2026-02-01",
    cf_dateTo: "2026-02-28",
    cf_sort: "letterDate",
    cf_dir: "desc",
    tab: "correspondence",
  });
  const result = await listMatterCorrespondence(user, matterId, parsed);

  assert.equal(result.total, 1);
  assert.equal(
    result.rows[0]?.letterDate.toISOString().slice(0, 10),
    "2026-02-15",
  );
});
