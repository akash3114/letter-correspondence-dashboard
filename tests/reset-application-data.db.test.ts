import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, expect, test } from "vitest";

import type { Prisma } from "@/generated/prisma/client";
import { can, canViewDashboard, type AuthorizationUser } from "@/lib/authz";
import {
  HO_ACCOUNT,
  PROJECT_MANAGER_ACCOUNTS,
} from "@/prisma/seed/assignments";
import { seedWith } from "@/prisma/seed/seed";
import {
  performResetTransaction,
  runResetCommand,
  writeResetAudit,
} from "@/scripts/reset-application-data";
import { db } from "./support/test-db";

const temporaryPassword = `${randomUUID()}!A1`;
let storageRoot: string;

afterEach(async () => {
  if (storageRoot) {
    await rm(storageRoot, { recursive: true, force: true });
  }
});

afterAll(async () => {
  await db.$disconnect();
});

async function makeStorageRoots() {
  storageRoot = await mkdtemp(path.join(tmpdir(), "letters-reset-db-"));
  const documentsRoot = path.join(storageRoot, "documents");
  const stagingRoot = path.join(storageRoot, "staging");
  const quarantineRoot = path.join(storageRoot, "quarantine");
  await mkdir(documentsRoot, { recursive: true });
  await mkdir(stagingRoot, { recursive: true });
  await mkdir(quarantineRoot, { recursive: true });
  await writeFile(path.join(documentsRoot, ".healthcheck"), "");
  await writeFile(path.join(stagingRoot, "leftover.part"), "staging");
  await writeFile(path.join(quarantineRoot, "unknown.bin"), "unknown");
  return { documentsRoot, stagingRoot, quarantineRoot };
}

async function createResetFixture(tx: Prisma.TransactionClient) {
  const suffix = randomUUID();
  const adminUsername = `reset-admin-${suffix}`;
  await seedWith(tx, {
    adminUsername,
    adminPassword: `${randomUUID()}!A1`,
  });
  const admin = await tx.user.findUniqueOrThrow({
    where: { username: adminUsername },
    include: { role: true },
  });
  await tx.user.updateMany({
    where: {
      isActive: true,
      role: { key: "SUPER_ADMIN" },
      id: { not: admin.id },
    },
    data: { isActive: false },
  });

  const standardProject = await tx.project.findUniqueOrThrow({
    where: { code: "KRK" },
  });
  const otherProject = await tx.project.findUniqueOrThrow({
    where: { code: "PA" },
  });
  const standardClaimType = await tx.claimType.findUniqueOrThrow({
    where: { code: "COS" },
  });
  const standardStatus = await tx.status.findUniqueOrThrow({
    where: { name: "Active/Open" },
  });
  const closedStatus = await tx.status.findUniqueOrThrow({
    where: { name: "Verified and Closed" },
  });
  const standardDocumentType = await tx.documentType.findUniqueOrThrow({
    where: { name: "Initial Letter" },
  });
  const closureDocumentType = await tx.documentType.findUniqueOrThrow({
    where: { name: "Closure Document" },
  });
  const fromParty = await tx.party.findFirstOrThrow({
    where: { name: "NHAI" },
  });
  const toParty = await tx.party.findFirstOrThrow({
    where: { name: "Contractors" },
  });
  const transition = await tx.statusTransition.findFirstOrThrow({
    where: {
      fromStatus: { name: "Active/Open" },
      actionKey: "submit",
    },
  });

  const customRole = await tx.customRole.create({
    data: { key: `reset-role-${suffix}`, name: `Reset role ${suffix}` },
  });
  const department = await tx.department.create({
    data: {
      name: `Reset department ${suffix}`,
      code: `RD-${suffix}`,
    },
  });
  const junkRole = await tx.role.findUniqueOrThrow({
    where: { key: "HO_USER" },
  });
  const junkUser = await tx.user.create({
    data: {
      username: `reset-user-${suffix}`,
      displayName: "Reset fixture user",
      email: `reset-user-${suffix}@example.test`,
      passwordHash: "fixture-only",
      roleId: junkRole.id,
      customRoleId: customRole.id,
      departmentId: department.id,
      mustChangePassword: false,
    },
  });
  await tx.account.create({
    data: {
      accountId: junkUser.id,
      providerId: "credential",
      userId: junkUser.id,
      password: junkUser.passwordHash,
    },
  });
  await tx.user.update({
    where: { id: admin.id },
    data: { customRoleId: customRole.id, departmentId: department.id },
  });
  await tx.customRolePermission.create({
    data: { roleId: customRole.id, action: "view" },
  });
  await tx.customRoleScopeGrant.create({
    data: {
      roleId: customRole.id,
      effect: "ALLOW",
      projectId: standardProject.id,
      actions: ["view"],
    },
  });
  await tx.userScopeGrant.create({
    data: {
      userId: junkUser.id,
      effect: "ALLOW",
      projectId: standardProject.id,
      actions: ["view"],
    },
  });
  await tx.session.create({
    data: {
      userId: junkUser.id,
      token: randomUUID(),
      expiresAt: new Date(Date.now() + 60_000),
    },
  });

  const matter = await tx.matter.create({
    data: {
      number: `RESET-${suffix}`,
      projectId: standardProject.id,
      entityId: standardProject.entityId,
      claimTypeId: standardClaimType.id,
      subject: "Reset fixture",
      raisedById: fromParty.id,
      raisedAgainstId: toParty.id,
      ownerUserId: junkUser.id,
      hoHandlerUserId: junkUser.id,
      statusId: standardStatus.id,
      ageingStartDate: new Date("2026-01-01T00:00:00.000Z"),
      initialClaimedAmount: 100n,
      currentClaimedAmount: 100n,
      createdBy: junkUser.id,
      updatedBy: junkUser.id,
    },
  });
  const firstLetter = await tx.correspondence.create({
    data: {
      matterId: matter.id,
      direction: "INCOMING",
      referenceNo: `REF-1-${suffix}`,
      letterDate: new Date("2026-01-02T00:00:00.000Z"),
      receivedSentDate: new Date("2026-01-02T00:00:00.000Z"),
      fromPartyId: fromParty.id,
      toPartyId: toParty.id,
      subject: "Reset fixture letter",
      createdBy: junkUser.id,
    },
  });
  const secondLetter = await tx.correspondence.create({
    data: {
      matterId: matter.id,
      direction: "OUTGOING",
      referenceNo: `REF-2-${suffix}`,
      letterDate: new Date("2026-01-03T00:00:00.000Z"),
      receivedSentDate: new Date("2026-01-03T00:00:00.000Z"),
      fromPartyId: toParty.id,
      toPartyId: fromParty.id,
      subject: "Reset fixture reply",
      createdBy: junkUser.id,
    },
  });
  await tx.correspondenceReference.create({
    data: {
      correspondenceId: secondLetter.id,
      referencedCorrespondenceId: firstLetter.id,
      matterId: matter.id,
    },
  });
  await tx.matter.update({
    where: { id: matter.id },
    data: { latestCorrespondenceId: secondLetter.id },
  });
  const document = await tx.document.create({
    data: {
      correspondenceId: firstLetter.id,
      documentTypeId: standardDocumentType.id,
      storagePath: `reset/${suffix}/letter.pdf`,
      originalName: "letter.pdf",
      sizeBytes: 10n,
      mimeType: "application/pdf",
      sha256: "a".repeat(64),
      uploadedBy: junkUser.id,
    },
  });
  await tx.amountRevision.create({
    data: {
      matterId: matter.id,
      field: "currentClaimedAmount",
      oldValue: 100n,
      newValue: 200n,
      reason: "Reset fixture",
      userId: junkUser.id,
    },
  });
  await tx.workflowEvent.create({
    data: {
      matterId: matter.id,
      fromStatusId: standardStatus.id,
      toStatusId: closedStatus.id,
      actionKey: "close",
      fromStatusName: "Active/Open",
      toStatusName: "Verified and Closed",
      documentId: document.id,
      userId: junkUser.id,
    },
  });
  await tx.auditEvent.create({
    data: {
      action: "fixture.created",
      entityType: "Matter",
      entityId: matter.id,
      userId: junkUser.id,
    },
  });

  const maxVersion = await tx.workflowConfigVersion.aggregate({
    _max: { version: true },
  });
  const nextVersion = (maxVersion._max.version ?? 0) + 1;
  const config = await tx.workflowConfigVersion.create({
    data: {
      version: nextVersion,
      status: "PUBLISHED",
      snapshot: { stages: [] },
      createdBy: junkUser.id,
      publishedBy: junkUser.id,
      publishedAt: new Date(),
    },
  });
  await tx.workflowConfigVersion.create({
    data: {
      version: nextVersion + 1,
      status: "DRAFT",
      snapshot: { stages: [] },
      createdBy: junkUser.id,
    },
  });
  const instance = await tx.workflowInstance.create({
    data: {
      matterId: matter.id,
      configVersionId: config.id,
      entryStageId: "stage-1",
    },
  });
  const token = await tx.workflowToken.create({
    data: {
      instanceId: instance.id,
      stageId: "stage-1",
      stageKey: "review",
      branchKey: "primary",
    },
  });
  await tx.workflowStageDecision.create({
    data: {
      instanceId: instance.id,
      tokenId: token.id,
      stageId: "stage-1",
      stageKey: "review",
      userId: junkUser.id,
      actionKey: "approve",
    },
  });
  await tx.workflowRoutingEvent.create({
    data: {
      matterId: matter.id,
      instanceId: instance.id,
      stageId: "stage-1",
      action: "entered",
      userId: junkUser.id,
    },
  });
  await tx.workflowApproval.create({
    data: {
      matterId: matter.id,
      transitionId: transition.id,
      configVersionId: config.id,
      userId: junkUser.id,
    },
  });
  await tx.workflowApprovalTarget.create({
    data: {
      transitionId: transition.id,
      kind: "USER",
      userId: junkUser.id,
    },
  });
  await tx.workflowCondition.create({
    data: {
      transitionId: transition.id,
      projectId: standardProject.id,
      documentTypeId: closureDocumentType.id,
    },
  });

  const demoEntity = await tx.entity.upsert({
    where: { code: "DEVSPV" },
    create: { code: "DEVSPV", name: "Dev test SPV" },
    update: {},
  });
  await tx.project.upsert({
    where: { code: "DEVP1" },
    create: {
      code: "DEVP1",
      name: "Dev test project",
      entityId: demoEntity.id,
    },
    update: {},
  });
  await tx.status.upsert({
    where: { name: "Open" },
    create: { name: "Open", category: "OPEN", isInitial: true },
    update: {},
  });
  await tx.status.upsert({
    where: { name: "Closed" },
    create: { name: "Closed", category: "CLOSED" },
    update: {},
  });
  await tx.claimType.upsert({
    where: { code: "RISK_CAUSE" },
    create: { code: "RISK_CAUSE", name: "Risk and Cause" },
    update: {},
  });
  await tx.documentType.upsert({
    where: { name: "Proposal" },
    create: { name: "Proposal" },
    update: {},
  });
  await tx.party.create({
    data: { name: `Demo party ${suffix}`, kind: "OTHER" },
  });
  await tx.ageingBucket.create({
    data: {
      id: randomUUID(),
      label: `Demo bucket ${suffix}`,
      minDays: 1,
      maxDays: 2,
    },
  });

  return {
    admin,
    adminUsername,
    junkUser,
    matter,
    config,
    otherProject,
    standardProject,
    standardClaimType,
    standardEntityId: standardProject.entityId,
    documentStoragePath: document.storagePath,
  };
}

async function withRolledBackReset(
  run: (
    tx: Prisma.TransactionClient,
    fixture: Awaited<ReturnType<typeof createResetFixture>>,
    roots: Awaited<ReturnType<typeof makeStorageRoots>>,
  ) => Promise<void>,
) {
  const rollback = new Error("Roll back the reset fixture.");
  const roots = await makeStorageRoots();
  await expect(
    db.$transaction(
      async (tx) => {
        const fixture = await createResetFixture(tx);
        await run(tx, fixture, roots);
        throw rollback;
      },
      { timeout: 180_000 },
    ),
  ).rejects.toBe(rollback);
}

test("resets business, workflow and access data in one rolled-back transaction", async () => {
  await withRolledBackReset(async (tx, fixture, roots) => {
    const result = await performResetTransaction(tx, {
      adminUsername: fixture.adminUsername,
      temporaryPassword,
      documentsRoot: roots.documentsRoot,
      stagingRoot: roots.stagingRoot,
      quarantineRoot: roots.quarantineRoot,
    });

    expect(result.storageManifest.documents).toContain(
      fixture.documentStoragePath,
    );
    expect(result.storageManifest.staging).toContain("leftover.part");
    expect(result.storageManifest.quarantineUnknown).toContain(
      ".quarantine/unknown.bin",
    );
    // No file is deleted before the surrounding transaction commits.
    expect(existsSync(path.join(roots.stagingRoot, "leftover.part"))).toBe(
      true,
    );
    expect(existsSync(path.join(roots.quarantineRoot, "unknown.bin"))).toBe(
      true,
    );
    expect(existsSync(path.join(roots.documentsRoot, ".healthcheck"))).toBe(
      true,
    );

    const after = result.after.counts;
    expect(after).toMatchObject({
      users: 20,
      superAdmins: 1,
      activeSuperAdmins: 1,
      projectManagers: 18,
      hoUsers: 1,
      nonAdminUsersRequiringPasswordChange: 19,
      projects: 28,
      entities: 3,
      claimTypes: 9,
      documentTypes: 11,
      statuses: 12,
      parties: 10,
      ageingBuckets: 6,
      roles: 3,
      scopeGrants: 29,
      projectGrants: 28,
      globalGrants: 1,
      matters: 0,
      correspondence: 0,
      correspondenceReferences: 0,
      documents: 0,
      amountRevisions: 0,
      workflowEvents: 0,
      auditEvents: 0,
      workflowConfigVersions: 0,
      workflowInstances: 0,
      workflowTokens: 0,
      workflowStageDecisions: 0,
      workflowRoutingEvents: 0,
      workflowApprovals: 0,
      workflowApprovalTargets: 0,
      workflowConditions: 0,
      sessions: 0,
      customRoles: 0,
      departments: 0,
    });

    const admin = await tx.user.findUniqueOrThrow({
      where: { username: fixture.adminUsername },
      include: { role: { include: { permissions: true } } },
    });
    expect(admin.role.key).toBe("SUPER_ADMIN");
    expect(admin.passwordHash).toBe(fixture.admin.passwordHash);
    expect(admin.mustChangePassword).toBe(fixture.admin.mustChangePassword);
    expect(admin.customRoleId).toBeNull();
    expect(admin.departmentId).toBeNull();

    const newUsers = await tx.user.findMany({
      where: { id: { not: admin.id } },
      include: {
        role: { include: { permissions: true } },
        scopeGrants: true,
      },
    });
    expect(newUsers).toHaveLength(19);
    for (const user of newUsers) {
      expect(user.mustChangePassword).toBe(true);
      expect(user.passwordChangedAt).toBeNull();
      expect(user.passwordHash).toMatch(/^\$argon2id\$/);
    }

    expect(
      await tx.account.count({ where: { userId: fixture.junkUser.id } }),
    ).toBe(0);
    const resetUsers = await tx.user.findMany({
      select: { id: true, passwordHash: true },
    });
    const resetAccounts = await tx.account.findMany({
      where: { providerId: "credential" },
      select: { userId: true, accountId: true, password: true },
    });
    expect(resetUsers).toHaveLength(20);
    expect(resetAccounts).toHaveLength(resetUsers.length);
    const userIds = new Set(resetUsers.map((user) => user.id));
    expect(resetAccounts.every((account) => userIds.has(account.userId))).toBe(
      true,
    );
    for (const user of resetUsers) {
      const account = resetAccounts.find(
        (candidate) => candidate.userId === user.id,
      );
      expect(account).toMatchObject({
        accountId: user.id,
        password: user.passwordHash,
      });
    }

    const projects = await tx.project.findMany({
      select: { id: true, code: true, entityId: true },
    });
    const projectIdByCode = new Map(
      projects.map((project) => [project.code, project]),
    );
    const claimType = await tx.claimType.findUniqueOrThrow({
      where: { code: "COS" },
    });

    for (const account of PROJECT_MANAGER_ACCOUNTS) {
      const user = newUsers.find(
        (candidate) => candidate.username === account.username,
      )!;
      const authorizationUser: AuthorizationUser = {
        role: {
          key: user.role.key,
          permissions: user.role.permissions.map((permission) => ({
            action: permission.action,
          })),
        },
        scopeGrants: user.scopeGrants.map((grant) => ({
          effect: grant.effect,
          entityId: grant.entityId,
          projectId: grant.projectId,
          claimTypeId: grant.claimTypeId,
          actions: grant.actions,
        })),
      };
      const assignedCode = account.projectCodes[0];
      const assigned = projectIdByCode.get(assignedCode)!;
      const unassigned = projects.find(
        (project) => !account.projectCodes.includes(project.code),
      )!;
      const scope = {
        entityId: assigned.entityId,
        projectId: assigned.id,
        claimTypeId: claimType.id,
      };
      expect(can(authorizationUser, "view", scope)).toBe(true);
      expect(can(authorizationUser, "create", scope)).toBe(true);
      expect(can(authorizationUser, "submit", scope)).toBe(true);
      expect(can(authorizationUser, "verify", scope)).toBe(false);
      expect(can(authorizationUser, "approve", scope)).toBe(false);
      expect(can(authorizationUser, "close", scope)).toBe(false);
      expect(can(authorizationUser, "view_audit", scope)).toBe(false);
      expect(can(authorizationUser, "configure", scope)).toBe(false);
      expect(canViewDashboard(authorizationUser)).toBe(false);
      expect(
        can(authorizationUser, "view", {
          entityId: unassigned.entityId,
          projectId: unassigned.id,
          claimTypeId: claimType.id,
        }),
      ).toBe(false);
    }

    const ho = newUsers.find(
      (candidate) => candidate.username === HO_ACCOUNT.username,
    )!;
    const hoAuthorization: AuthorizationUser = {
      role: {
        key: ho.role.key,
        permissions: ho.role.permissions.map((permission) => ({
          action: permission.action,
        })),
      },
      scopeGrants: ho.scopeGrants.map((grant) => ({
        effect: grant.effect,
        entityId: grant.entityId,
        projectId: grant.projectId,
        claimTypeId: grant.claimTypeId,
        actions: grant.actions,
      })),
    };
    expect(canViewDashboard(hoAuthorization)).toBe(true);
    for (const project of projects) {
      const scope = {
        entityId: project.entityId,
        projectId: project.id,
        claimTypeId: claimType.id,
      };
      expect(can(hoAuthorization, "view", scope)).toBe(true);
      expect(can(hoAuthorization, "create", scope)).toBe(true);
      expect(can(hoAuthorization, "verify", scope)).toBe(true);
      expect(can(hoAuthorization, "approve", scope)).toBe(true);
      expect(can(hoAuthorization, "close", scope)).toBe(true);
      expect(can(hoAuthorization, "view_audit", scope)).toBe(false);
      expect(can(hoAuthorization, "configure", scope)).toBe(false);
    }

    const adminAuthorization: AuthorizationUser = {
      role: {
        key: admin.role.key,
        permissions: admin.role.permissions.map((permission) => ({
          action: permission.action,
        })),
      },
      scopeGrants: [],
    };
    expect(canViewDashboard(adminAuthorization)).toBe(true);
    expect(can(adminAuthorization, "configure")).toBe(true);
    expect(can(adminAuthorization, "view_audit")).toBe(true);

    const trigger = await tx.$queryRawUnsafe<{ tgenabled: string }[]>(
      "SELECT tgenabled::text AS tgenabled FROM pg_trigger WHERE tgname = $1 AND tgrelid = to_regclass($2)",
      "WorkflowConfigVersion_published_immutable",
      '"WorkflowConfigVersion"',
    );
    expect(trigger[0]?.tgenabled).toBe("O");

    await writeResetAudit(tx, result);
    const audits = await tx.auditEvent.findMany();
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      action: "system.data_reset",
      entityType: "System",
    });
    expect(audits[0].meta).toMatchObject({
      result: "completed",
      counts: { users: 20, projects: 28 },
    });
    expect(JSON.stringify(audits[0])).not.toMatch(
      /\$argon2id\$|@nhit\.co\.in|shreejitnair|laxmikhilnani/i,
    );
  });
}, 180_000);

test("refuses unexpected project codes until the dry-run is explicitly allowed", async () => {
  await withRolledBackReset(async (tx, fixture, roots) => {
    const entity = await tx.entity.findUniqueOrThrow({
      where: { code: "NHIT-EASTERN" },
    });
    await tx.project.create({
      data: {
        code: `EXTRA-${fixture.adminUsername}`,
        name: "Unexpected project",
        entityId: entity.id,
      },
    });

    await expect(
      performResetTransaction(tx, {
        adminUsername: fixture.adminUsername,
        temporaryPassword,
        documentsRoot: roots.documentsRoot,
        stagingRoot: roots.stagingRoot,
        quarantineRoot: roots.quarantineRoot,
      }),
    ).rejects.toThrow(/unexpected project/i);

    const result = await performResetTransaction(tx, {
      adminUsername: fixture.adminUsername,
      temporaryPassword,
      documentsRoot: roots.documentsRoot,
      stagingRoot: roots.stagingRoot,
      quarantineRoot: roots.quarantineRoot,
      allowExtraProjects: true,
    });
    expect(result.after.counts.projects).toBe(28);
  });
}, 180_000);

test("runs a second reset deterministically in the same transaction", async () => {
  await withRolledBackReset(async (tx, fixture, roots) => {
    const first = await performResetTransaction(tx, {
      adminUsername: fixture.adminUsername,
      temporaryPassword,
      documentsRoot: roots.documentsRoot,
      stagingRoot: roots.stagingRoot,
      quarantineRoot: roots.quarantineRoot,
    });
    const second = await performResetTransaction(tx, {
      adminUsername: fixture.adminUsername,
      temporaryPassword,
      documentsRoot: roots.documentsRoot,
      stagingRoot: roots.stagingRoot,
      quarantineRoot: roots.quarantineRoot,
    });

    expect(second.after.counts).toEqual(first.after.counts);
    expect(second.access).toMatchObject({
      projectManagers: first.access.projectManagers,
      hoUsers: first.access.hoUsers,
      projectGrants: first.access.projectGrants,
      globalGrants: first.access.globalGrants,
    });
    expect(await tx.user.count()).toBe(20);
    expect(await tx.userScopeGrant.count()).toBe(29);
    expect(await tx.auditEvent.count()).toBe(0);
  });
}, 180_000);

test("a real dry-run is read-only and repeatable", async () => {
  const roots = await makeStorageRoots();
  const backupFile = path.join(storageRoot, "letters.dump");
  await writeFile(backupFile, "verified backup");
  const before = await db.user.count();

  const args = [
    "--backup",
    backupFile,
    "--documents-root",
    roots.documentsRoot,
    "--staging-root",
    roots.stagingRoot,
    "--manifest",
    path.join(storageRoot, "manifest.json"),
  ];
  const dependencies = {
    databaseUrl: process.env.TEST_DATABASE_URL,
    log: () => {},
  };

  const first = await runResetCommand(args, dependencies);
  const second = await runResetCommand(args, dependencies);

  expect(first.executed).toBe(false);
  expect(second.executed).toBe(false);
  if (first.executed || second.executed) {
    throw new Error("Expected both resets to remain dry-runs.");
  }
  expect(second.preview.counts).toEqual(first.preview.counts);
  expect(await db.user.count()).toBe(before);
  expect(await db.matter.count()).toBe(0);
}, 120_000);
