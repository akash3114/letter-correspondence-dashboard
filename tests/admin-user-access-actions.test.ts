import { beforeEach, describe, expect, it, vi } from "vitest";

const ids = {
  actor: "00000000-0000-4000-8000-000000000001",
  user: "00000000-0000-4000-8000-000000000002",
  superAdminRole: "00000000-0000-4000-8000-000000000003",
  nextRole: "00000000-0000-4000-8000-000000000004",
  customRole: "00000000-0000-4000-8000-000000000005",
  department: "00000000-0000-4000-8000-000000000006",
  projectA: "00000000-0000-4000-8000-000000000007",
  projectB: "00000000-0000-4000-8000-000000000008",
};

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  logAudit: vi.fn(),
  refresh: vi.fn(),
  transaction: vi.fn(),
  queryRaw: vi.fn(),
  findUser: vi.fn(),
  countUsers: vi.fn(),
  updateUser: vi.fn(),
  createUser: vi.fn(),
  findRole: vi.fn(),
  findCustomRole: vi.fn(),
  findDepartment: vi.fn(),
  findProjects: vi.fn(),
  createGrant: vi.fn(),
  createCredentialAccount: vi.fn(),
  provisionEntraUser: vi.fn(),
  deleteSessions: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireUser: mocks.requireUser }));
vi.mock("@/lib/audit", () => ({ logAudit: mocks.logAudit }));
vi.mock("@/lib/db", () => ({ db: { $transaction: mocks.transaction } }));
vi.mock("next/cache", () => ({ refresh: mocks.refresh }));
vi.mock("@/lib/auth/credential-account", () => ({
  createCredentialAccount: mocks.createCredentialAccount,
  updateCredentialPassword: vi.fn(),
}));
vi.mock("@/lib/auth/password", () => ({
  hashPassword: vi.fn(async () => "hashed-password"),
  validatePasswordPolicy: vi.fn(() => null),
}));
vi.mock("@/lib/auth/sso-link", () => {
  class SsoLinkError extends Error {}
  return {
    SsoLinkError,
    validateApprovalJustification: (value: string | undefined) => {
      const normalized = (value ?? "").trim();
      if (normalized.length < 3) {
        throw new SsoLinkError(
          "Enter the approval or exception justification.",
        );
      }
      return normalized;
    },
    provisionEntraUser: mocks.provisionEntraUser,
    relinkEntraAccount: vi.fn(),
    convertLocalToEntra: vi.fn(),
    convertEntraToLocal: vi.fn(),
  };
});

import {
  addEntraUserAction,
  createUserAction,
  updateUserAction,
} from "@/app/(workspace)/admin/users/actions";

const tx = {
  $queryRaw: mocks.queryRaw,
  user: {
    findUniqueOrThrow: mocks.findUser,
    count: mocks.countUsers,
    update: mocks.updateUser,
    create: mocks.createUser,
  },
  role: { findUniqueOrThrow: mocks.findRole },
  customRole: { findUnique: mocks.findCustomRole },
  department: { findUnique: mocks.findDepartment },
  project: { findMany: mocks.findProjects },
  userScopeGrant: { create: mocks.createGrant },
  session: { deleteMany: mocks.deleteSessions },
};

function formOf(values: Record<string, string | string[]>) {
  const form = new FormData();
  for (const [key, value] of Object.entries(values)) {
    for (const item of [value].flat()) form.append(key, item);
  }
  return form;
}

function accessForm(overrides: Record<string, string | string[]> = {}) {
  return formOf({
    userId: ids.user,
    roleId: ids.nextRole,
    isActive: "on",
    ...overrides,
  });
}

describe("updateUserAction atomic access save", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireUser.mockResolvedValue({
      id: ids.actor,
      role: { key: "SUPER_ADMIN", permissions: [{ action: "configure" }] },
      scopeGrants: [],
    });
    mocks.transaction.mockImplementation((fn) => fn(tx));
    mocks.findUser.mockResolvedValue({
      id: ids.user,
      isActive: true,
      authSource: "LOCAL",
      role: { key: "SUPER_ADMIN" },
      customRoleId: null,
      departmentId: null,
    });
    mocks.findRole.mockResolvedValue({
      id: ids.nextRole,
      key: "SUPER_ADMIN",
    });
    mocks.findCustomRole.mockResolvedValue({ id: ids.customRole });
    mocks.findDepartment.mockResolvedValue({ id: ids.department });
    mocks.countUsers.mockResolvedValue(1);
  });

  it("saves system role, custom role, department and active state in one transaction", async () => {
    const result = await updateUserAction(
      {},
      accessForm({
        customRoleId: ids.customRole,
        departmentId: ids.department,
      }),
    );

    expect(result).toEqual({ ok: true });
    expect(mocks.queryRaw).toHaveBeenCalledTimes(1);
    expect(mocks.updateUser).toHaveBeenCalledWith({
      where: { id: ids.user },
      data: {
        roleId: ids.nextRole,
        isActive: true,
        customRoleId: ids.customRole,
        departmentId: ids.department,
      },
    });
    expect(mocks.deleteSessions).not.toHaveBeenCalled();
    expect(mocks.logAudit).toHaveBeenNthCalledWith(1, tx, {
      userId: ids.actor,
      action: "user.updated",
      entityType: "User",
      entityId: ids.user,
      before: { role: "SUPER_ADMIN", isActive: true },
      after: { role: "SUPER_ADMIN", isActive: true },
    });
    expect(mocks.logAudit).toHaveBeenNthCalledWith(2, tx, {
      userId: ids.actor,
      action: "user.context_updated",
      entityType: "User",
      entityId: ids.user,
      before: { id: ids.user, customRoleId: null, departmentId: null },
      after: {
        id: ids.user,
        customRoleId: ids.customRole,
        departmentId: ids.department,
      },
    });
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  });

  it("deactivation revokes sessions and records the revocation", async () => {
    const result = await updateUserAction({}, accessForm({ isActive: "off" }));

    expect(result).toEqual({ ok: true });
    expect(mocks.updateUser).toHaveBeenCalledWith({
      where: { id: ids.user },
      data: {
        roleId: ids.nextRole,
        isActive: false,
        customRoleId: null,
        departmentId: null,
      },
    });
    expect(mocks.deleteSessions).toHaveBeenCalledWith({
      where: { userId: ids.user },
    });
    expect(mocks.logAudit).toHaveBeenNthCalledWith(1, tx, {
      userId: ids.actor,
      action: "user.updated",
      entityType: "User",
      entityId: ids.user,
      before: { role: "SUPER_ADMIN", isActive: true },
      after: {
        role: "SUPER_ADMIN",
        isActive: false,
        activeSessionsRevoked: true,
      },
    });
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  });

  it("rejects removing the last active Super Admin before writing", async () => {
    mocks.countUsers.mockResolvedValue(0);

    await expect(
      updateUserAction({}, accessForm({ isActive: "off" })),
    ).resolves.toEqual({
      error: "At least one active local Super Admin must remain.",
    });

    expect(mocks.updateUser).not.toHaveBeenCalled();
    expect(mocks.deleteSessions).not.toHaveBeenCalled();
    expect(mocks.logAudit).not.toHaveBeenCalled();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("rejects a missing custom role without writing", async () => {
    mocks.findCustomRole.mockResolvedValue(null);

    await expect(
      updateUserAction(
        {},
        accessForm({
          customRoleId: ids.customRole,
          departmentId: ids.department,
        }),
      ),
    ).resolves.toEqual({ error: "Select an existing custom role." });

    expect(mocks.updateUser).not.toHaveBeenCalled();
    expect(mocks.deleteSessions).not.toHaveBeenCalled();
    expect(mocks.logAudit).not.toHaveBeenCalled();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("rejects a missing department without writing", async () => {
    mocks.findDepartment.mockResolvedValue(null);

    await expect(
      updateUserAction(
        {},
        accessForm({
          customRoleId: ids.customRole,
          departmentId: ids.department,
        }),
      ),
    ).resolves.toEqual({ error: "Select an existing department." });

    expect(mocks.updateUser).not.toHaveBeenCalled();
    expect(mocks.deleteSessions).not.toHaveBeenCalled();
    expect(mocks.logAudit).not.toHaveBeenCalled();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("rejects malformed references without writing", async () => {
    await expect(
      updateUserAction({}, accessForm({ customRoleId: "not-a-uuid" })),
    ).resolves.toEqual({ error: "Select an existing custom role." });

    await expect(
      updateUserAction({}, accessForm({ departmentId: "not-a-uuid" })),
    ).resolves.toEqual({ error: "Select an existing department." });

    expect(mocks.updateUser).not.toHaveBeenCalled();
    expect(mocks.logAudit).not.toHaveBeenCalled();
  });

  it("refuses an actor without user-management permission", async () => {
    mocks.requireUser.mockResolvedValue({
      id: ids.actor,
      role: { key: "HO_USER", permissions: [{ action: "configure" }] },
      scopeGrants: [],
    });

    await expect(updateUserAction({}, accessForm())).rejects.toThrow(
      "not allowed to manage user access",
    );
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
});

function createForm(overrides: Record<string, string | string[]> = {}) {
  return formOf({
    username: "new-user",
    displayName: "New User",
    email: "",
    password: "long enough password",
    roleId: ids.nextRole,
    exceptionJustification: "approved local exception",
    ...overrides,
  });
}

function entraCreateForm(overrides: Record<string, string | string[]> = {}) {
  return formOf({
    username: "entra-user",
    displayName: "Entra User",
    email: "",
    oid: "00000000-0000-4000-8000-000000000099",
    roleId: ids.nextRole,
    ...overrides,
  });
}

function auditEntries(action: string) {
  return mocks.logAudit.mock.calls
    .filter(([, entry]) => entry.action === action)
    .map(([, entry]) => entry);
}

describe("create user access assignment", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireUser.mockResolvedValue({
      id: ids.actor,
      role: { key: "SUPER_ADMIN", permissions: [{ action: "configure" }] },
      scopeGrants: [],
    });
    mocks.transaction.mockImplementation((fn) => fn(tx));
    mocks.findRole.mockResolvedValue({
      id: ids.nextRole,
      key: "PROJECT_MANAGER",
    });
    mocks.findCustomRole.mockResolvedValue({
      id: ids.customRole,
      isActive: true,
    });
    mocks.findDepartment.mockResolvedValue({
      id: ids.department,
      isActive: true,
    });
    mocks.findProjects.mockImplementation(
      async ({ where }: { where: { id: { in: string[] } } }) =>
        where.id.in.map((id) => ({ id, isActive: true })),
    );
    mocks.createUser.mockResolvedValue({ id: ids.user });
    let grantSequence = 0;
    mocks.createGrant.mockImplementation(
      async ({ data }: { data: Record<string, unknown> }) => ({
        id: `grant-${++grantSequence}`,
        ...data,
      }),
    );
    mocks.provisionEntraUser.mockResolvedValue({ id: ids.user });
  });

  it("creates a local user with role context and one ALLOW grant per project", async () => {
    const result = await createUserAction(
      {},
      createForm({
        customRoleId: ids.customRole,
        departmentId: ids.department,
        projectIds: [ids.projectA, ids.projectB],
      }),
    );

    expect(result).toEqual({ ok: true });
    expect(mocks.createUser).toHaveBeenCalledWith({
      data: expect.objectContaining({
        username: "new-user",
        roleId: ids.nextRole,
        customRoleId: ids.customRole,
        departmentId: ids.department,
        authSource: "LOCAL",
      }),
    });
    expect(mocks.createCredentialAccount).toHaveBeenCalledWith(
      tx,
      ids.user,
      "hashed-password",
    );
    expect(mocks.createGrant).toHaveBeenCalledTimes(2);
    expect(mocks.createGrant).toHaveBeenNthCalledWith(1, {
      data: {
        userId: ids.user,
        effect: "ALLOW",
        projectId: ids.projectA,
        actions: [],
      },
    });
    expect(mocks.createGrant).toHaveBeenNthCalledWith(2, {
      data: {
        userId: ids.user,
        effect: "ALLOW",
        projectId: ids.projectB,
        actions: [],
      },
    });
    expect(auditEntries("user.created")).toHaveLength(1);
    expect(auditEntries("user.scope_grant_created")).toHaveLength(2);
    expect(auditEntries("user.scope_grant_created")[0]).toMatchObject({
      entityType: "UserScopeGrant",
      entityId: "grant-1",
      after: {
        userId: ids.user,
        projectId: ids.projectA,
        effect: "ALLOW",
        actions: [],
      },
    });
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  });

  it("deduplicates repeated local project selections", async () => {
    const result = await createUserAction(
      {},
      createForm({
        projectIds: [ids.projectA, ids.projectA.toUpperCase(), ids.projectA],
      }),
    );

    expect(result).toEqual({ ok: true });
    expect(mocks.createGrant).toHaveBeenCalledTimes(1);
    expect(mocks.createGrant).toHaveBeenCalledWith({
      data: {
        userId: ids.user,
        effect: "ALLOW",
        projectId: ids.projectA,
        actions: [],
      },
    });
    expect(auditEntries("user.scope_grant_created")).toHaveLength(1);
  });

  it("rejects a malformed local project before any write", async () => {
    const result = await createUserAction(
      {},
      createForm({ projectIds: "not-a-uuid" }),
    );

    expect(result).toEqual({ error: "Select an existing project." });
    expect(mocks.findProjects).not.toHaveBeenCalled();
    expect(mocks.createUser).not.toHaveBeenCalled();
    expect(mocks.createGrant).not.toHaveBeenCalled();
    expect(mocks.logAudit).not.toHaveBeenCalled();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("rejects a missing local project before any write", async () => {
    mocks.findProjects.mockResolvedValue([]);

    const result = await createUserAction(
      {},
      createForm({ projectIds: [ids.projectA] }),
    );

    expect(result).toEqual({ error: "Select an existing project." });
    expect(mocks.createUser).not.toHaveBeenCalled();
    expect(mocks.createGrant).not.toHaveBeenCalled();
    expect(mocks.logAudit).not.toHaveBeenCalled();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("rejects an inactive local project before any write", async () => {
    mocks.findProjects.mockResolvedValue([
      { id: ids.projectA, isActive: false },
    ]);

    const result = await createUserAction(
      {},
      createForm({ projectIds: [ids.projectA] }),
    );

    expect(result).toEqual({ error: "Select an active project." });
    expect(mocks.createUser).not.toHaveBeenCalled();
    expect(mocks.createGrant).not.toHaveBeenCalled();
    expect(mocks.logAudit).not.toHaveBeenCalled();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("rejects malformed or missing local role context before any write", async () => {
    await expect(
      createUserAction({}, createForm({ customRoleId: "not-a-uuid" })),
    ).resolves.toEqual({ error: "Select an existing custom role." });
    await expect(
      createUserAction({}, createForm({ departmentId: "not-a-uuid" })),
    ).resolves.toEqual({ error: "Select an existing department." });
    await expect(
      createUserAction({}, createForm({ roleId: "not-a-uuid" })),
    ).resolves.toEqual({ error: "Select a system role." });

    mocks.findCustomRole.mockResolvedValue(null);
    await expect(
      createUserAction({}, createForm({ customRoleId: ids.customRole })),
    ).resolves.toEqual({ error: "Select an existing custom role." });

    mocks.findCustomRole.mockResolvedValue({
      id: ids.customRole,
      isActive: false,
    });
    await expect(
      createUserAction({}, createForm({ customRoleId: ids.customRole })),
    ).resolves.toEqual({ error: "Select an active custom role." });

    mocks.findDepartment.mockResolvedValue(null);
    await expect(
      createUserAction({}, createForm({ departmentId: ids.department })),
    ).resolves.toEqual({ error: "Select an existing department." });

    mocks.findDepartment.mockResolvedValue({
      id: ids.department,
      isActive: false,
    });
    await expect(
      createUserAction({}, createForm({ departmentId: ids.department })),
    ).resolves.toEqual({ error: "Select an active department." });

    expect(mocks.createUser).not.toHaveBeenCalled();
    expect(mocks.createGrant).not.toHaveBeenCalled();
    expect(mocks.logAudit).not.toHaveBeenCalled();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("creates an Entra user with role context and deduplicated ALLOW grants", async () => {
    const result = await addEntraUserAction(
      {},
      entraCreateForm({
        customRoleId: ids.customRole,
        departmentId: ids.department,
        projectIds: [ids.projectA, ids.projectA, ids.projectB],
      }),
    );

    expect(result).toEqual({ ok: true });
    expect(mocks.provisionEntraUser).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        actorId: ids.actor,
        roleId: ids.nextRole,
        customRoleId: ids.customRole,
        departmentId: ids.department,
      }),
    );
    expect(mocks.createGrant).toHaveBeenCalledTimes(2);
    expect(mocks.createGrant).toHaveBeenNthCalledWith(1, {
      data: {
        userId: ids.user,
        effect: "ALLOW",
        projectId: ids.projectA,
        actions: [],
      },
    });
    expect(auditEntries("user.scope_grant_created")).toHaveLength(2);
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  });

  it("rejects an invalid Entra project before provisioning", async () => {
    mocks.findProjects.mockResolvedValue([
      { id: ids.projectA, isActive: false },
    ]);

    const result = await addEntraUserAction(
      {},
      entraCreateForm({ projectIds: [ids.projectA] }),
    );

    expect(result).toEqual({ error: "Select an active project." });
    expect(mocks.provisionEntraUser).not.toHaveBeenCalled();
    expect(mocks.createGrant).not.toHaveBeenCalled();
    expect(mocks.logAudit).not.toHaveBeenCalled();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("rejects malformed or missing Entra role context before provisioning", async () => {
    await expect(
      addEntraUserAction({}, entraCreateForm({ customRoleId: "not-a-uuid" })),
    ).resolves.toEqual({ error: "Select an existing custom role." });
    await expect(
      addEntraUserAction({}, entraCreateForm({ departmentId: "not-a-uuid" })),
    ).resolves.toEqual({ error: "Select an existing department." });

    mocks.findCustomRole.mockResolvedValue(null);
    await expect(
      addEntraUserAction({}, entraCreateForm({ customRoleId: ids.customRole })),
    ).resolves.toEqual({ error: "Select an existing custom role." });

    mocks.findDepartment.mockResolvedValue({
      id: ids.department,
      isActive: false,
    });
    await expect(
      addEntraUserAction({}, entraCreateForm({ departmentId: ids.department })),
    ).resolves.toEqual({ error: "Select an active department." });

    expect(mocks.provisionEntraUser).not.toHaveBeenCalled();
    expect(mocks.createGrant).not.toHaveBeenCalled();
    expect(mocks.logAudit).not.toHaveBeenCalled();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("refuses an Entra create from an actor without permission", async () => {
    mocks.requireUser.mockResolvedValue({
      id: ids.actor,
      role: { key: "HO_USER", permissions: [{ action: "configure" }] },
      scopeGrants: [],
    });

    await expect(addEntraUserAction({}, entraCreateForm())).rejects.toThrow(
      "not allowed to manage user access",
    );
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
});
