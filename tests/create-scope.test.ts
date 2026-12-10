import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Action, Prisma } from "@/generated/prisma/client";
import type { CurrentUser } from "@/lib/auth";

const ID = {
  projectA: "22222222-2222-4222-8222-222222222222",
  projectB: "22222222-2222-4222-8222-222222222223",
  claimType: "33333333-3333-4333-8333-333333333333",
  claimTypeB: "33333333-3333-4333-8333-333333333334",
  partyA: "44444444-4444-4444-8444-444444444444",
  partyB: "55555555-5555-4555-8555-555555555555",
  letterType: "66666666-6666-4666-8666-666666666666",
  status: "77777777-7777-4777-8777-777777777777",
  matter: "11111111-1111-4111-8111-111111111111",
  correspondence: "88888888-8888-4888-8888-888888888888",
  owner: "99999999-9999-4999-8999-999999999999",
  hoHandler: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
};

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  can: vi.fn(),
  canAny: vi.fn(),
  scopeWhere: vi.fn(),
  projectScopeWhere: vi.fn(),
  claimTypeScopeWhere: vi.fn(),
  logAudit: vi.fn(),
  redirect: vi.fn(),
  revalidatePath: vi.fn(),
  resolveMatterAssignments: vi.fn(),
  saveUpload: vi.fn(),
  discardUpload: vi.fn(),
  matterFindMany: vi.fn(),
  matterCreate: vi.fn(),
  matterUpdate: vi.fn(),
  projectFindFirst: vi.fn(),
  statusFindFirst: vi.fn(),
  documentTypeFindMany: vi.fn(),
  correspondenceCreate: vi.fn(),
  correspondenceCreateMany: vi.fn(),
  correspondenceFindFirstOrThrow: vi.fn(),
  documentCreate: vi.fn(),
  transaction: vi.fn(),
  settingFindMany: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireUser: mocks.requireUser }));
vi.mock("@/lib/authz", () => ({
  can: mocks.can,
  canAny: mocks.canAny,
  scopeWhere: mocks.scopeWhere,
  projectScopeWhere: mocks.projectScopeWhere,
  claimTypeScopeWhere: mocks.claimTypeScopeWhere,
}));
vi.mock("@/lib/audit", () => ({ logAudit: mocks.logAudit }));
vi.mock("@/lib/matter-assignments", () => ({
  resolveMatterAssignments: mocks.resolveMatterAssignments,
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/navigation", () => ({
  redirect: mocks.redirect,
  notFound: vi.fn(),
}));
vi.mock("@/lib/storage", () => ({
  saveUpload: mocks.saveUpload,
  discardUpload: mocks.discardUpload,
  streamDocument: vi.fn(),
  isUploadScanningAvailable: vi.fn(),
}));
vi.mock("@/lib/db", () => ({
  db: {
    matter: {
      create: mocks.matterCreate,
      findMany: mocks.matterFindMany,
      update: mocks.matterUpdate,
      findFirst: vi.fn(),
    },
    project: { findFirst: mocks.projectFindFirst },
    status: { findFirst: mocks.statusFindFirst },
    documentType: { findMany: mocks.documentTypeFindMany, findFirst: vi.fn() },
    correspondence: {
      create: mocks.correspondenceCreate,
      createMany: mocks.correspondenceCreateMany,
      findFirstOrThrow: mocks.correspondenceFindFirstOrThrow,
    },
    document: { create: mocks.documentCreate, findFirst: vi.fn() },
    setting: { findMany: mocks.settingFindMany },
    $transaction: (
      fn: (tx: Record<string, unknown>) => Promise<unknown>,
      options: unknown,
    ) => mocks.transaction(fn, options),
  },
}));

import { createClaimWithLetters } from "@/app/(workspace)/claims/actions";

type Grant = CurrentUser["scopeGrants"][number];
type Where = Record<string, unknown>;

/** Minimal evaluator for the project filters produced by projectScopeWhere. */
function projectMatches(where: Where | undefined, project: Where): boolean {
  if (!where || Object.keys(where).length === 0) return true;
  if (Array.isArray(where.AND)) {
    return (where.AND as Where[]).every((part) =>
      projectMatches(part, project),
    );
  }
  if (Array.isArray(where.OR)) {
    return (where.OR as Where[]).some((part) => projectMatches(part, project));
  }
  if (where.NOT) return !projectMatches(where.NOT as Where, project);
  if (where.id !== undefined) {
    const id = where.id as string | { in?: string[] };
    return typeof id === "object" && id.in
      ? id.in.includes(String(project.id))
      : id === project.id;
  }
  if (where.entityId !== undefined) return where.entityId === project.entityId;
  return true;
}

function currentUser(grants: Grant[]): CurrentUser {
  return {
    id: "creator",
    username: "creator",
    displayName: "Creator",
    email: null,
    authSource: "LOCAL",
    mustChangePassword: false,
    role: {
      id: "role-ho",
      key: "HO_USER",
      name: "HO User",
      permissions: [],
    },
    scopeGrants: grants,
  };
}

const createGrant: Grant = {
  effect: "ALLOW",
  entityId: null,
  projectId: ID.projectA,
  claimTypeId: ID.claimType,
  actions: ["create"] as Action[],
};

function validCreateForm(
  projectId = ID.projectA,
  claimTypeId = ID.claimType,
): FormData {
  const form = new FormData();
  form.set("projectId", projectId);
  form.set("claimTypeId", claimTypeId);
  form.set("subject", "Claim subject");
  form.set("raisedById", ID.partyA);
  form.set("raisedAgainstId", ID.partyB);
  form.set("initialClaimedAmountCrore", "12.5");
  form.set("letterCount", "1");
  form.set("letters.0.direction", "INCOMING");
  form.set("letters.0.letterTypeId", ID.letterType);
  form.set("letters.0.referenceNo", "REF-1");
  form.set("letters.0.letterDate", "2026-01-01");
  form.set("letters.0.receivedSentDate", "2026-01-02");
  form.set("letters.0.fromPartyId", ID.partyA);
  form.set("letters.0.toPartyId", ID.partyB);
  form.set("letters.0.letterSubject", "Notice");
  form.set("letters.0.summary", "Notice of claim for the service road works.");
  form.set("letters.0.statedAmountCrore", "1.5");
  form.set(
    "files.0",
    new File(["pdf"], "scan.pdf", { type: "application/pdf" }),
  );
  return form;
}

describe("createClaimWithLetters project scope", () => {
  beforeEach(async () => {
    vi.resetAllMocks();
    mocks.settingFindMany.mockResolvedValue([]);
    const authz =
      await vi.importActual<typeof import("@/lib/authz")>("@/lib/authz");
    mocks.can.mockImplementation(authz.can);
    mocks.canAny.mockImplementation(authz.canAny);
    mocks.scopeWhere.mockImplementation(authz.scopeWhere);
    mocks.projectScopeWhere.mockImplementation(authz.projectScopeWhere);
    mocks.requireUser.mockResolvedValue(currentUser([createGrant]));

    mocks.transaction.mockImplementation(
      async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          matter: {
            findMany: mocks.matterFindMany,
            create: mocks.matterCreate,
            update: mocks.matterUpdate,
          },
          correspondence: {
            create: mocks.correspondenceCreate,
            createMany: mocks.correspondenceCreateMany,
            findFirstOrThrow: mocks.correspondenceFindFirstOrThrow,
          },
          document: { create: mocks.documentCreate },
        }),
    );
    // The project lookup applies the create-scope predicate to the requested
    // project, just as the real database would.
    mocks.projectFindFirst.mockImplementation(
      async ({ where }: { where: Prisma.ProjectWhereInput }) => {
        const conditions = where.AND as Where[];
        const requested = conditions[0] as Where;
        const scope = conditions[1] as Where;
        const id = String(requested.id);
        if (id !== ID.projectA && id !== ID.projectB) return null;
        if (!projectMatches(scope, { id, entityId: "entity-a" })) return null;
        return {
          id,
          code: id === ID.projectA ? "NH48" : "NH99",
          entityId: "entity-a",
          entity: { code: "SPV" },
        };
      },
    );
    mocks.statusFindFirst.mockResolvedValue({ id: ID.status });
    mocks.documentTypeFindMany.mockResolvedValue([{ id: ID.letterType }]);
    mocks.resolveMatterAssignments.mockResolvedValue({
      ok: true,
      priority: null,
      ownerUserId: null,
      hoHandlerUserId: null,
      dueDate: null,
    });
    mocks.matterFindMany.mockResolvedValue([]);
    mocks.matterCreate.mockResolvedValue({ id: ID.matter });
    mocks.correspondenceCreate.mockResolvedValue({ id: ID.correspondence });
    mocks.correspondenceCreateMany.mockResolvedValue({ count: 0 });
    mocks.correspondenceFindFirstOrThrow.mockResolvedValue({
      id: ID.correspondence,
    });
    mocks.documentCreate.mockResolvedValue({ id: "document" });
    mocks.saveUpload.mockResolvedValue({
      storagePath: "SPV/NH48/NH48-2026-0001/letter/scan.pdf",
      originalName: "scan.pdf",
      sizeBytes: BigInt(3),
      mimeType: "application/pdf",
      sha256: "abc",
      scanStatus: "CLEAN",
    });
  });

  it("creates in a project covered by the user's create grant", async () => {
    const user = await mocks.requireUser();
    const result = await createClaimWithLetters({}, validCreateForm());

    expect(result?.message ?? "").toBe("");
    expect(mocks.canAny).toHaveBeenCalledWith(user, "create");
    expect(mocks.projectScopeWhere).toHaveBeenCalledWith(user, "create");
    expect(mocks.projectFindFirst).toHaveBeenCalledWith({
      where: expect.objectContaining({
        AND: [
          { id: ID.projectA, isActive: true },
          { OR: [{ id: ID.projectA }] },
        ],
      }),
      select: expect.anything(),
    });
    expect(mocks.can).toHaveBeenCalledWith(user, "create", {
      entityId: "entity-a",
      projectId: ID.projectA,
      claimTypeId: ID.claimType,
    });
    expect(mocks.matterCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        projectId: ID.projectA,
        entityId: "entity-a",
        claimTypeId: ID.claimType,
      }),
      select: { id: true },
    });
    expect(mocks.redirect).toHaveBeenCalledWith(`/claims/${ID.matter}`);
  });

  it("does not create in a project outside the create grant", async () => {
    const user = await mocks.requireUser();
    const result = await createClaimWithLetters(
      {},
      validCreateForm(ID.projectB),
    );

    expect(mocks.canAny).toHaveBeenCalledWith(user, "create");
    expect(mocks.projectScopeWhere).toHaveBeenCalledWith(user, "create");
    expect(mocks.projectFindFirst).toHaveBeenCalledWith({
      where: expect.objectContaining({
        AND: [
          { id: ID.projectB, isActive: true },
          { OR: [{ id: ID.projectA }] },
        ],
      }),
      select: expect.anything(),
    });
    expect(result.fieldErrors?.projectId).toMatch(/active project/i);
    expect(mocks.matterCreate).not.toHaveBeenCalled();
    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("rejects a claim type outside the create scope even when posted directly", async () => {
    const user = await mocks.requireUser();
    const result = await createClaimWithLetters(
      {},
      validCreateForm(ID.projectA, ID.claimTypeB),
    );

    expect(mocks.can).toHaveBeenCalledWith(user, "create", {
      entityId: "entity-a",
      projectId: ID.projectA,
      claimTypeId: ID.claimTypeB,
    });
    expect(result.fieldErrors?.projectId).toMatch(/permission/i);
    expect(mocks.matterCreate).not.toHaveBeenCalled();
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("does not create in a project denied to an otherwise eligible creator", async () => {
    const user = currentUser([
      createGrant,
      {
        effect: "DENY",
        entityId: null,
        projectId: ID.projectB,
        claimTypeId: null,
        actions: ["create"] as Action[],
      },
    ]);
    mocks.requireUser.mockResolvedValue(user);

    const result = await createClaimWithLetters(
      {},
      validCreateForm(ID.projectB),
    );

    // A scoped deny must not trip the global gate ...
    expect(mocks.canAny).toHaveBeenCalledWith(user, "create");
    expect(await mocks.canAny(user, "create")).toBe(true);
    // ... but it removes the project from the picker and lookup.
    expect(mocks.projectFindFirst).toHaveBeenCalledWith({
      where: expect.objectContaining({
        AND: [
          { id: ID.projectB, isActive: true },
          {
            AND: [
              { OR: [{ id: ID.projectA }] },
              { NOT: { OR: [{ id: ID.projectB }] } },
            ],
          },
        ],
      }),
      select: expect.anything(),
    });
    expect(result.fieldErrors?.projectId).toMatch(/active project/i);
    expect(mocks.matterCreate).not.toHaveBeenCalled();
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("persists the validated priority, owner, HO handler and due date", async () => {
    const dueDate = new Date("2026-02-01T00:00:00.000Z");
    mocks.resolveMatterAssignments.mockResolvedValue({
      ok: true,
      priority: "High",
      ownerUserId: ID.owner,
      hoHandlerUserId: ID.hoHandler,
      dueDate,
    });
    const form = validCreateForm();
    form.set("priority", "High");
    form.set("ownerUserId", ID.owner);
    form.set("hoHandlerUserId", ID.hoHandler);
    form.set("dueDate", "2026-02-01");

    const result = await createClaimWithLetters({}, form);

    expect(result?.message ?? "").toBe("");
    expect(mocks.resolveMatterAssignments).toHaveBeenCalledWith(
      {
        priority: "High",
        ownerUserId: ID.owner,
        hoHandlerUserId: ID.hoHandler,
        dueDate: "2026-02-01",
      },
      {
        entityId: "entity-a",
        projectId: ID.projectA,
        claimTypeId: ID.claimType,
      },
    );
    expect(mocks.matterCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        priority: "High",
        ownerUserId: ID.owner,
        hoHandlerUserId: ID.hoHandler,
        dueDate,
      }),
      select: { id: true },
    });
  });

  it("rejects an ineligible HO handler from a direct post before any write", async () => {
    mocks.resolveMatterAssignments.mockResolvedValue({
      ok: false,
      fieldErrors: {
        hoHandlerUserId:
          "Select an active Head Office handler who can verify this project.",
      },
    });
    const form = validCreateForm();
    form.set("hoHandlerUserId", ID.hoHandler);

    const result = await createClaimWithLetters({}, form);

    expect(result.fieldErrors?.hoHandlerUserId).toMatch(/verify/i);
    expect(mocks.matterCreate).not.toHaveBeenCalled();
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("stops before any database read when create is globally denied", async () => {
    const user = currentUser([
      {
        effect: "DENY",
        entityId: null,
        projectId: null,
        claimTypeId: null,
        actions: ["create"] as Action[],
      },
    ]);
    mocks.requireUser.mockResolvedValue(user);

    const result = await createClaimWithLetters({}, validCreateForm());

    expect(result.message).toMatch(/permission/i);
    expect(mocks.canAny).toHaveBeenCalledWith(user, "create");
    expect(mocks.projectScopeWhere).not.toHaveBeenCalled();
    expect(mocks.projectFindFirst).not.toHaveBeenCalled();
    expect(mocks.matterCreate).not.toHaveBeenCalled();
  });
});
