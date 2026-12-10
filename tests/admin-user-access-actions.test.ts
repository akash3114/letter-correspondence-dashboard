import { beforeEach, describe, expect, it, vi } from "vitest";

const ids = {
  actor: "00000000-0000-4000-8000-000000000001",
  user: "00000000-0000-4000-8000-000000000002",
  superAdminRole: "00000000-0000-4000-8000-000000000003",
  nextRole: "00000000-0000-4000-8000-000000000004",
  customRole: "00000000-0000-4000-8000-000000000005",
  department: "00000000-0000-4000-8000-000000000006",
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
  findRole: vi.fn(),
  findCustomRole: vi.fn(),
  findDepartment: vi.fn(),
  deleteSessions: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireUser: mocks.requireUser }));
vi.mock("@/lib/audit", () => ({ logAudit: mocks.logAudit }));
vi.mock("@/lib/db", () => ({ db: { $transaction: mocks.transaction } }));
vi.mock("next/cache", () => ({ refresh: mocks.refresh }));

import { updateUserAction } from "@/app/(workspace)/admin/users/actions";

const tx = {
  $queryRaw: mocks.queryRaw,
  user: {
    findUniqueOrThrow: mocks.findUser,
    count: mocks.countUsers,
    update: mocks.updateUser,
  },
  role: { findUniqueOrThrow: mocks.findRole },
  customRole: { findUnique: mocks.findCustomRole },
  department: { findUnique: mocks.findDepartment },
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
