import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { afterAll, test } from "vitest";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "./support/test-db";
import { can, scopeWhere, type AuthorizationUser } from "@/lib/authz";
import { outstandingAmount } from "@/lib/financials";

const largeAmount = 9_007_199_254_740_993n;
const instant = new Date("2026-11-25T17:48:28.656+05:30");

async function createFixture(tx: Prisma.TransactionClient) {
  const suffix = randomUUID();
  const entity = await tx.entity.create({
    data: { code: `SPV-${suffix}`, name: "Test SPV" },
  });
  const otherEntity = await tx.entity.create({
    data: { code: `OTHER-${suffix}`, name: "Other SPV" },
  });
  const project = await tx.project.create({
    data: {
      code: `PROJECT-${suffix}`,
      name: "Test project",
      entityId: entity.id,
      lengthKm: "123.456",
    },
  });
  const claimType = await tx.claimType.create({
    data: { code: `CLAIM-${suffix}`, name: "Test claim" },
  });
  const role = await tx.role.upsert({
    where: { key: "SUPER_ADMIN" },
    create: { key: "SUPER_ADMIN", name: "Test role" },
    update: {},
  });
  const user = await tx.user.create({
    data: {
      username: `test-${suffix}`,
      displayName: "Test user",
      passwordHash: "fixture-only-not-a-password-hash",
      roleId: role.id,
    },
  });
  const from = await tx.party.create({
    data: { name: "Test sender", kind: "SPV" },
  });
  const to = await tx.party.create({
    data: { name: "Test recipient", kind: "NHAI" },
  });
  const status = await tx.status.create({
    data: { name: `Open-${suffix}`, category: "OPEN", isInitial: true },
  });
  const matterData = {
    projectId: project.id,
    entityId: entity.id,
    claimTypeId: claimType.id,
    subject: "Database contract",
    raisedById: from.id,
    raisedAgainstId: to.id,
    statusId: status.id,
    ageingStartDate: new Date("2026-11-25T00:00:00.000Z"),
    initialClaimedAmount: largeAmount,
    currentClaimedAmount: largeAmount,
    approvedAmount: largeAmount - 1n,
    settledAmount: largeAmount,
    createdBy: user.id,
    updatedBy: user.id,
    createdAt: instant,
  };
  const matter = await tx.matter.create({
    data: { ...matterData, number: `TEST-1-${suffix}` },
  });
  const otherMatter = await tx.matter.create({
    data: { ...matterData, number: `TEST-2-${suffix}` },
  });
  const letterData = {
    direction: "INCOMING" as const,
    referenceNo: "REF-1",
    letterDate: new Date("2026-11-24T00:00:00.000Z"),
    receivedSentDate: new Date("2026-11-25T00:00:00.000Z"),
    fromPartyId: from.id,
    toPartyId: to.id,
    subject: "Test letter",
    createdBy: user.id,
  };
  const firstLetter = await tx.correspondence.create({
    data: { ...letterData, matterId: matter.id },
  });
  const secondLetter = await tx.correspondence.create({
    data: { ...letterData, referenceNo: "REF-2", matterId: matter.id },
  });
  const foreignLetter = await tx.correspondence.create({
    data: { ...letterData, matterId: otherMatter.id },
  });

  return {
    entity,
    otherEntity,
    project,
    role,
    user,
    status,
    matter,
    otherMatter,
    matterData,
    firstLetter,
    secondLetter,
    foreignLetter,
  };
}

type Fixture = Awaited<ReturnType<typeof createFixture>>;

async function withFixture(
  run: (tx: Prisma.TransactionClient, fixture: Fixture) => Promise<void>,
) {
  const rollback = new Error("Roll back the database contract fixture.");

  try {
    await db.$transaction(
      async (tx) => {
        await run(tx, await createFixture(tx));
        throw rollback;
      },
      { timeout: 15_000 },
    );
  } catch (error) {
    if (error !== rollback) throw error;
  }
}

afterAll(async () => {
  await db.$disconnect();
});

test("scope filters agree with access decisions for database rows", async () => {
  await withFixture(async (tx, fixture) => {
    const user: AuthorizationUser = {
      role: { key: "PROJECT_MANAGER", permissions: [{ action: "view" }] },
      scopeGrants: [
        {
          effect: "ALLOW",
          entityId: null,
          projectId: null,
          claimTypeId: null,
          actions: ["view"],
        },
        {
          effect: "DENY",
          entityId: fixture.entity.id,
          projectId: fixture.project.id,
          claimTypeId: fixture.matter.claimTypeId,
          actions: ["view"],
        },
      ],
    };
    const scope = {
      entityId: fixture.matter.entityId,
      projectId: fixture.matter.projectId,
      claimTypeId: fixture.matter.claimTypeId,
    };
    assert.equal(can(user, "view", scope), false);
    assert.equal(
      await tx.matter.count({
        where: { AND: [{ id: fixture.matter.id }, scopeWhere(user, "view")] },
      }),
      0,
    );
    user.scopeGrants = [user.scopeGrants[0]];
    assert.equal(can(user, "view", scope), true);
    assert.equal(
      await tx.matter.count({
        where: { AND: [{ id: fixture.matter.id }, scopeWhere(user, "view")] },
      }),
      1,
    );
    const otherProject = await tx.project.create({
      data: {
        code: `OTHER-${fixture.matter.id}`,
        name: "Unassigned project",
        entityId: fixture.otherEntity.id,
      },
    });
    const otherMatter = await tx.matter.create({
      data: {
        ...fixture.matterData,
        number: `OTHER-${fixture.matter.id}`,
        entityId: fixture.otherEntity.id,
        projectId: otherProject.id,
      },
    });
    user.scopeGrants = [
      {
        effect: "ALLOW",
        entityId: fixture.entity.id,
        projectId: fixture.project.id,
        claimTypeId: null,
        actions: ["edit"],
      },
    ];
    assert.equal(can(user, "view", scope), true);
    assert.equal(
      can(user, "view", {
        entityId: otherMatter.entityId,
        projectId: otherMatter.projectId,
        claimTypeId: otherMatter.claimTypeId,
      }),
      false,
    );
    const visible = await tx.matter.findMany({
      where: {
        AND: [
          { id: { in: [fixture.matter.id, otherMatter.id] } },
          scopeWhere(user, "view"),
        ],
      },
      select: { id: true },
    });
    assert.deepEqual(
      visible.map((row) => row.id),
      [fixture.matter.id],
    );
    user.scopeGrants = [];
    assert.equal(can(user, "view", scope), false);
    assert.equal(await tx.matter.count({ where: scopeWhere(user, "view") }), 0);
  });
});

test("round-trips exact rupees, dates, optional fields, and relation metadata", async () => {
  await withFixture(async (tx, fixture) => {
    const matter = await tx.matter.findUniqueOrThrow({
      where: { id: fixture.matter.id },
      include: { project: true },
    });

    assert.equal(matter.currentClaimedAmount, largeAmount);
    assert.equal(matter.initialClaimedAmount, largeAmount);
    assert.equal(matter.approvedAmount, largeAmount - 1n);
    assert.equal(matter.settledAmount, largeAmount);
    assert.equal(
      outstandingAmount(matter.approvedAmount, matter.settledAmount),
      -1n,
    );
    assert.equal(matter.createdAt.toISOString(), "2026-11-25T12:18:28.656Z");
    assert.equal(
      matter.ageingStartDate.toISOString(),
      "2026-11-25T00:00:00.000Z",
    );
    assert.equal(matter.project.lengthKm?.toString(), "123.456");
    assert.equal(matter.latestCorrespondenceId, null);
    assert.equal(matter.ownerUserId, null);
    assert.equal(matter.hoHandlerUserId, null);
    assert.equal(matter.closedAt, null);
    assert.equal(fixture.firstLetter.statedAmount, null);

    const grant = await tx.userScopeGrant.create({
      data: {
        userId: fixture.user.id,
        effect: "ALLOW",
        actions: ["view", "create"],
      },
    });
    assert.equal(grant.entityId, null);
    assert.equal(grant.projectId, null);
    assert.equal(grant.claimTypeId, null);
    assert.deepEqual(grant.actions, ["view", "create"]);

    const transition = await tx.statusTransition.create({
      data: {
        fromStatusId: fixture.status.id,
        toStatusId: fixture.status.id,
        actionKey: "submit",
        label: "Submit",
        allowedRoles: { connect: { id: fixture.role.id } },
      },
      include: { allowedRoles: true },
    });
    assert.equal(transition.allowedRoles[0].id, fixture.role.id);
  });
});

test("accepts same-matter references and latest pointers; preserves document/history links", async () => {
  await withFixture(async (tx, fixture) => {
    await tx.correspondenceReference.create({
      data: {
        matterId: fixture.matter.id,
        correspondenceId: fixture.secondLetter.id,
        referencedCorrespondenceId: fixture.firstLetter.id,
      },
    });
    const updated = await tx.matter.update({
      where: { id: fixture.matter.id },
      data: { latestCorrespondenceId: fixture.secondLetter.id },
      include: { latestCorrespondence: true },
    });
    assert.equal(updated.latestCorrespondence?.id, fixture.secondLetter.id);

    const documentType = await tx.documentType.create({
      data: { name: `Letter-${fixture.matter.id}` },
    });
    const documentData = {
      correspondenceId: fixture.firstLetter.id,
      documentTypeId: documentType.id,
      originalName: "letter.pdf",
      sizeBytes: 123n,
      mimeType: "application/pdf",
      sha256: "a".repeat(64),
      uploadedBy: fixture.user.id,
    };
    const original = await tx.document.create({
      data: {
        ...documentData,
        storagePath: `${fixture.matter.id}/original.pdf`,
      },
    });
    const correction = await tx.document.create({
      data: {
        ...documentData,
        storagePath: `${fixture.matter.id}/correction.pdf`,
        supersedesDocumentId: original.id,
      },
      include: { supersedesDocument: true },
    });
    assert.equal(correction.supersedesDocument?.id, original.id);
    assert.equal(correction.scanStatus, "PENDING");
    assert.equal(correction.storageProvider, "LOCAL");
    assert.equal(correction.storageKey, null);

    const remote = await tx.document.create({
      data: {
        ...documentData,
        storagePath: `${fixture.matter.id}/remote.pdf`,
        storageProvider: "SHAREPOINT",
        storageKey: "remote-item-1",
      },
    });
    assert.equal(remote.storageProvider, "SHAREPOINT");
    assert.equal(remote.storageKey, "remote-item-1");

    const revision = await tx.amountRevision.create({
      data: {
        matterId: fixture.matter.id,
        field: "currentClaimedAmount",
        oldValue: largeAmount,
        newValue: largeAmount + 1n,
        reason: "Test revision",
        userId: fixture.user.id,
      },
    });
    assert.equal(revision.newValue, largeAmount + 1n);

    const event = await tx.workflowEvent.create({
      data: {
        matterId: fixture.matter.id,
        fromStatusId: fixture.status.id,
        toStatusId: fixture.status.id,
        actionKey: "submit",
        fromStatusName: "Snapshot before",
        toStatusName: "Snapshot after",
        documentId: correction.id,
        userId: fixture.user.id,
      },
    });
    await tx.status.update({
      where: { id: fixture.status.id },
      data: { name: `Renamed-${fixture.status.id}` },
    });
    const saved = await tx.workflowEvent.findUniqueOrThrow({
      where: { id: event.id },
    });
    assert.equal(saved.fromStatusName, "Snapshot before");

    const audit = await tx.auditEvent.create({
      data: {
        action: "failed_login",
        entityType: "User",
        before: { amount: largeAmount.toString() },
        meta: { anonymous: true },
      },
    });
    assert.equal(audit.userId, null);
    assert.deepEqual(audit.before, { amount: largeAmount.toString() });
  });
});

test("keeps the initial claimed amount immutable after creation", async () => {
  await withFixture(async (tx, fixture) => {
    await assert.rejects(
      tx.matter.update({
        where: { id: fixture.matter.id },
        data: { initialClaimedAmount: largeAmount + 1n },
      }),
      /initialClaimedAmount|immutable/i,
    );
  });

  await withFixture(async (tx, fixture) => {
    const updated = await tx.matter.update({
      where: { id: fixture.matter.id },
      data: { currentClaimedAmount: largeAmount + 1n },
    });
    assert.equal(updated.currentClaimedAmount, largeAmount + 1n);
    assert.equal(updated.initialClaimedAmount, largeAmount);
  });
});

test("enforces the four fixed priorities on new writes", async () => {
  await withFixture(async (tx, fixture) => {
    await assert.rejects(
      tx.matter.create({
        data: {
          ...fixture.matterData,
          number: `INVALID-PRIORITY-${fixture.matter.id}`,
          priority: "Urgent",
        },
      }),
      /Matter_priority_check|check constraint/i,
    );
  });

  await withFixture(async (tx, fixture) => {
    await assert.rejects(
      tx.matter.update({
        where: { id: fixture.matter.id },
        data: { priority: "Urgent" },
      }),
      /Matter_priority_check|check constraint/i,
    );
  });

  await withFixture(async (tx, fixture) => {
    for (const priority of ["Low", "Medium", "High", "Critical"]) {
      const updated = await tx.matter.update({
        where: { id: fixture.matter.id },
        data: { priority },
      });
      assert.equal(updated.priority, priority);
    }
  });
});

test("rejects a denormalized matter entity that does not own its project", async () => {
  await withFixture(async (tx, fixture) => {
    await assert.rejects(
      tx.matter.create({
        data: {
          ...fixture.matterData,
          number: `INVALID-${fixture.matter.id}`,
          entityId: fixture.otherEntity.id,
        },
      }),
      { code: "P2003" },
    );
  });
});

test("rejects a latest correspondence pointer into another matter", async () => {
  await withFixture(async (tx, fixture) => {
    await assert.rejects(
      tx.matter.update({
        where: { id: fixture.matter.id },
        data: { latestCorrespondenceId: fixture.foreignLetter.id },
      }),
      { code: "P2003" },
    );
  });
});

test("rejects correspondence references spanning matters", async () => {
  await withFixture(async (tx, fixture) => {
    await assert.rejects(
      tx.correspondenceReference.create({
        data: {
          matterId: fixture.matter.id,
          correspondenceId: fixture.firstLetter.id,
          referencedCorrespondenceId: fixture.foreignLetter.id,
        },
      }),
      { code: "P2003" },
    );
  });
});

test("rejects duplicate matter numbers", async () => {
  await withFixture(async (tx, fixture) => {
    await assert.rejects(
      tx.matter.create({
        data: { ...fixture.matterData, number: fixture.matter.number },
      }),
      { code: "P2002" },
    );
  });
});

test("restricts deletion of a master referenced by business records", async () => {
  await withFixture(async (tx, fixture) => {
    await assert.rejects(
      tx.project.delete({ where: { id: fixture.project.id } }),
      { code: "P2003" },
    );
  });
});
