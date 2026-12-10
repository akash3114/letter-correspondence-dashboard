import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import type { Action, RoleKey } from "@/generated/prisma/client";
import type { CurrentUser } from "@/lib/auth";
import {
  createRoutingFromTemplate,
  type WorkflowDesignerOptions,
} from "@/lib/workflow-usability";
import { db } from "./support/test-db";

const actor = vi.hoisted(() => ({ user: null as CurrentUser | null }));
vi.mock("@/lib/auth", () => ({ requireUser: async () => actor.user }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const { runWorkflowTestAction, previewWorkflowPublishAction } =
  await import("@/app/(workspace)/admin/workflow/usability-actions");
const { publishGuidedWorkflow } =
  await import("@/app/(workspace)/admin/workflow/actions");

const suffix = randomUUID();
const createdRoles: string[] = [];
const userIds: string[] = [];
const configIds: string[] = [];
let superRoleId: string;
let pmRoleId: string;
let hoRoleId: string;
let superUserId: string;
let pmUserId: string;
let hoUserId: string;
let entityId: string;
let projectId: string;
let claimTypeId: string;
let partyId: string;
let documentTypeId: string;
let statusOpenId: string;
let statusReviewId: string;
let statusClosedId: string;
let matterId: string;
let correspondenceId: string;
let documentId: string;

const allActions: Action[] = [
  "view",
  "edit",
  "submit",
  "verify",
  "approve",
  "close",
];

function currentUser(
  id: string,
  name: string,
  roleId: string,
  roleKey: RoleKey,
): CurrentUser {
  return {
    id,
    username: name,
    displayName: name,
    email: null,
    authSource: "LOCAL",
    mustChangePassword: false,
    role: {
      id: roleId,
      key: roleKey,
      name: roleKey,
      permissions: allActions.map((action) => ({ action })),
    },
    departmentId: null,
    customRoleId: null,
    scopeGrants: [
      {
        effect: "ALLOW",
        entityId: null,
        projectId: null,
        claimTypeId: null,
        actions: allActions,
      },
    ],
  };
}

const designerOptions = (): WorkflowDesignerOptions => ({
  statuses: [
    {
      value: statusOpenId,
      label: "Test Open",
      category: "OPEN",
      isInitial: true,
    },
    {
      value: statusReviewId,
      label: "Test Review",
      category: "OPEN",
      isInitial: false,
    },
    {
      value: statusClosedId,
      label: "Test Closed",
      category: "CLOSED",
      isInitial: false,
    },
  ],
  roles: [
    { value: pmRoleId, label: "Test PM", key: "PROJECT_MANAGER" },
    { value: hoRoleId, label: "Test HO", key: "HO_USER" },
  ],
  customRoles: [],
  departments: [],
  users: [
    { value: pmUserId, label: "Test PM User" },
    { value: hoUserId, label: "Test HO User" },
  ],
  projects: [{ value: projectId, label: "Test Project" }],
  documentTypes: [{ value: documentTypeId, label: "Test document" }],
  people: [
    {
      value: pmUserId,
      label: "Test PM User",
      roleId: pmRoleId,
      roleKey: "PROJECT_MANAGER",
      roleName: "Test PM",
      customRoleId: null,
      departmentId: null,
      isActive: true,
      actions: allActions,
      scopeGrants: [],
    },
    {
      value: hoUserId,
      label: "Test HO User",
      roleId: hoRoleId,
      roleKey: "HO_USER",
      roleName: "Test HO",
      customRoleId: null,
      departmentId: null,
      isActive: true,
      actions: allActions,
      scopeGrants: [],
    },
  ],
});

async function role(key: RoleKey, name: string) {
  const existing = await db.role.findUnique({ where: { key } });
  if (existing) return existing.id;
  const created = await db.role.create({ data: { key, name } });
  createdRoles.push(created.id);
  return created.id;
}

beforeAll(async () => {
  superRoleId = await role("SUPER_ADMIN", "Test Super Admin");
  pmRoleId = await role("PROJECT_MANAGER", "Test Project Manager");
  hoRoleId = await role("HO_USER", "Test Head Office");

  const makeUser = async (name: string, roleId: string) => {
    const user = await db.user.create({
      data: {
        username: `${name}-${suffix}`,
        displayName: name,
        passwordHash: "test",
        roleId,
        mustChangePassword: false,
      },
    });
    userIds.push(user.id);
    await db.userScopeGrant.create({
      data: {
        userId: user.id,
        effect: "ALLOW",
        actions: allActions,
      },
    });
    return user.id;
  };
  superUserId = await makeUser("Test Super", superRoleId);
  pmUserId = await makeUser("Test PM User", pmRoleId);
  hoUserId = await makeUser("Test HO User", hoRoleId);

  const entity = await db.entity.create({
    data: { code: `USAB-${suffix}`, name: "Test Entity" },
  });
  entityId = entity.id;
  const project = await db.project.create({
    data: {
      entityId,
      code: `USAB-P-${suffix}`,
      name: "Test Project",
    },
  });
  projectId = project.id;
  const claimType = await db.claimType.create({
    data: { code: `USAB-C-${suffix}`, name: "Test Claim Type" },
  });
  claimTypeId = claimType.id;
  const party = await db.party.create({
    data: { name: `Test Party ${suffix}`, kind: "NHAI" },
  });
  partyId = party.id;
  const documentType = await db.documentType.create({
    data: { name: `Test document ${suffix}` },
  });
  documentTypeId = documentType.id;
  const statuses = await Promise.all(
    [
      ["Test Open", "OPEN", true, 0],
      ["Test Review", "OPEN", false, 1],
      ["Test Closed", "CLOSED", false, 2],
    ].map(([name, category, isInitial, sortOrder]) =>
      db.status.create({
        data: {
          name: `${name} ${suffix}`,
          category: category as "OPEN" | "CLOSED",
          isInitial: Boolean(isInitial),
          sortOrder: Number(sortOrder),
        },
      }),
    ),
  );
  [statusOpenId, statusReviewId, statusClosedId] = statuses.map(
    (status) => status.id,
  );
  const matter = await db.matter.create({
    data: {
      number: `USAB-${suffix}`,
      projectId,
      entityId,
      claimTypeId,
      subject: "Guided workflow test claim",
      raisedById: partyId,
      raisedAgainstId: partyId,
      statusId: statusOpenId,
      ageingStartDate: new Date("2026-01-01T00:00:00.000Z"),
      initialClaimedAmount: 100n,
      currentClaimedAmount: 100n,
      createdBy: pmUserId,
      updatedBy: pmUserId,
    },
  });
  matterId = matter.id;
  const correspondence = await db.correspondence.create({
    data: {
      matterId,
      direction: "INCOMING",
      referenceNo: `REF-${suffix}`,
      letterDate: new Date("2026-01-02T00:00:00.000Z"),
      receivedSentDate: new Date("2026-01-02T00:00:00.000Z"),
      fromPartyId: partyId,
      toPartyId: partyId,
      subject: "Completion certificate",
      createdBy: pmUserId,
    },
  });
  correspondenceId = correspondence.id;
  const document = await db.document.create({
    data: {
      correspondenceId,
      documentTypeId,
      storagePath: `test/${suffix}.pdf`,
      originalName: "completion.pdf",
      sizeBytes: 10n,
      mimeType: "application/pdf",
      sha256: "a".repeat(64),
      scanStatus: "CLEAN",
      uploadedBy: pmUserId,
    },
  });
  documentId = document.id;
});

afterAll(async () => {
  if (documentId) await db.document.deleteMany({ where: { id: documentId } });
  if (correspondenceId) {
    await db.correspondence.deleteMany({ where: { id: correspondenceId } });
  }
  if (matterId) {
    await db.workflowEvent.deleteMany({ where: { matterId } });
    await db.auditEvent.deleteMany({ where: { entityId: matterId } });
    await db.matter.deleteMany({ where: { id: matterId } });
  }
  if (userIds.length > 0) {
    await db.auditEvent.deleteMany({ where: { userId: { in: userIds } } });
    await db.userScopeGrant.deleteMany({ where: { userId: { in: userIds } } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
  }
  if (configIds.length > 0) {
    await db.$executeRawUnsafe(
      'ALTER TABLE "WorkflowConfigVersion" DISABLE TRIGGER "WorkflowConfigVersion_published_immutable"',
    );
    try {
      await db.workflowConfigVersion.deleteMany({
        where: { id: { in: configIds } },
      });
    } finally {
      await db.$executeRawUnsafe(
        'ALTER TABLE "WorkflowConfigVersion" ENABLE TRIGGER "WorkflowConfigVersion_published_immutable"',
      );
    }
  }
  if (documentTypeId) {
    await db.documentType.deleteMany({ where: { id: documentTypeId } });
  }
  if (statusOpenId) {
    await db.status.deleteMany({
      where: { id: { in: [statusOpenId, statusReviewId, statusClosedId] } },
    });
  }
  if (partyId) await db.party.deleteMany({ where: { id: partyId } });
  if (claimTypeId) {
    await db.claimType.deleteMany({ where: { id: claimTypeId } });
  }
  if (projectId) await db.project.deleteMany({ where: { id: projectId } });
  if (entityId) await db.entity.deleteMany({ where: { id: entityId } });
  if (createdRoles.length > 0) {
    await db.role.deleteMany({ where: { id: { in: createdRoles } } });
  }
  await db.$disconnect();
});

async function writeCounts() {
  const [
    matters,
    configs,
    workflowEvents,
    audits,
    instances,
    tokens,
    decisions,
    routingEvents,
  ] = await Promise.all([
    db.matter.count(),
    db.workflowConfigVersion.count(),
    db.workflowEvent.count(),
    db.auditEvent.count(),
    db.workflowInstance.count(),
    db.workflowToken.count(),
    db.workflowStageDecision.count(),
    db.workflowRoutingEvent.count(),
  ]);
  return {
    matters,
    configs,
    workflowEvents,
    audits,
    instances,
    tokens,
    decisions,
    routingEvents,
  };
}

describe("guided workflow read-only actions", () => {
  test("uses real roles, permissions, claims and clean documents without writing", async () => {
    actor.user = currentUser(
      superUserId,
      "Test Super",
      superRoleId,
      "SUPER_ADMIN",
    );
    const routing = createRoutingFromTemplate(
      "simple-approval",
      designerOptions(),
    );
    const before = await writeCounts();
    const result = await runWorkflowTestAction({
      routing,
      matterId,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.context.claim).toContain("Guided workflow test claim");
    expect(result.context.cleanDocuments).toBe(1);
    expect(
      result.result.events.some((event) =>
        event.people?.includes("Test HO User"),
      ),
    ).toBe(true);
    expect(await writeCounts()).toEqual(before);
  });

  test("previews publish impact without writing configuration or audit rows", async () => {
    actor.user = currentUser(
      superUserId,
      "Test Super",
      superRoleId,
      "SUPER_ADMIN",
    );
    const routing = createRoutingFromTemplate(
      "simple-approval",
      designerOptions(),
    );
    const before = await writeCounts();
    const preview = await previewWorkflowPublishAction({ routing });
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    expect(preview.canPublish).toBe(true);
    expect(preview.continuing).toContain(
      `USAB-${suffix} — Guided workflow test claim`,
    );
    expect(await writeCounts()).toEqual(before);
  });

  test("rejects unauthenticated and non-super-admin direct calls", async () => {
    const routing = createRoutingFromTemplate(
      "simple-approval",
      designerOptions(),
    );
    actor.user = null;
    const before = await writeCounts();
    expect((await runWorkflowTestAction({ routing, matterId })).ok).toBe(false);
    expect((await previewWorkflowPublishAction({ routing })).ok).toBe(false);
    const anonymousPublish = await publishGuidedWorkflow({ routing });
    expect(anonymousPublish.message).toMatch(/permission/i);
    expect(await writeCounts()).toEqual(before);

    actor.user = currentUser(
      pmUserId,
      "Test PM User",
      pmRoleId,
      "PROJECT_MANAGER",
    );
    expect((await runWorkflowTestAction({ routing, matterId })).ok).toBe(false);
    expect((await previewWorkflowPublishAction({ routing })).ok).toBe(false);
    const nonAdminPublish = await publishGuidedWorkflow({ routing });
    expect(nonAdminPublish.message).toMatch(/permission/i);
    expect(await writeCounts()).toEqual(before);
  });
});
