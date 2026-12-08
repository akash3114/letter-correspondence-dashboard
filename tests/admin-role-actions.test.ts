import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  canManageUsers: vi.fn(),
  logAudit: vi.fn(),
  transaction: vi.fn(),
  revalidate: vi.fn(),
  departmentCreate: vi.fn(),
  customRoleCreate: vi.fn(),
  customRolePermissionCreateMany: vi.fn(),
  customRoleScopeGrantCreateMany: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireUser: mocks.requireUser }));
vi.mock("@/lib/authz", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/authz")>();
  return { ...actual, canManageUsers: mocks.canManageUsers };
});
vi.mock("@/lib/audit", () => ({ logAudit: mocks.logAudit }));
vi.mock("@/lib/db", () => ({ db: { $transaction: mocks.transaction } }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));

import {
  saveCustomRole,
  saveDepartment,
} from "@/app/(workspace)/admin/users/role-actions";

describe("role configuration actions", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireUser.mockResolvedValue({
      id: "admin",
      role: { key: "SUPER_ADMIN" },
    });
    mocks.canManageUsers.mockReturnValue(true);
    mocks.transaction.mockImplementation((fn) =>
      fn({
        department: { findUnique: vi.fn(), create: mocks.departmentCreate },
        customRole: { findUnique: vi.fn(), create: mocks.customRoleCreate },
        customRolePermission: {
          createMany: mocks.customRolePermissionCreateMany,
        },
        customRoleScopeGrant: {
          createMany: mocks.customRoleScopeGrantCreateMany,
        },
      }),
    );
    mocks.departmentCreate.mockResolvedValue({
      id: "dept-id",
      name: "Legal",
      code: "LEGAL",
      isActive: true,
    });
    mocks.customRoleCreate.mockResolvedValue({
      id: "role-id",
      key: "LEGAL_REVIEWER",
      name: "Legal reviewer",
      isActive: true,
    });
  });

  it("creates a department, audits it and revalidates the unified page", async () => {
    const form = new FormData();
    form.set("name", "Legal");
    form.set("code", "LEGAL");
    form.set("isActive", "on");

    const result = await saveDepartment({}, form);

    expect(result).toEqual({ message: "Department saved." });
    expect(mocks.departmentCreate).toHaveBeenCalledWith({
      data: { name: "Legal", code: "LEGAL", isActive: true },
    });
    expect(mocks.logAudit).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: "config.department_saved",
        entityId: "dept-id",
      }),
    );
    expect(mocks.revalidate).toHaveBeenCalledWith("/admin/users");
  });

  it("saves a custom role with its permissions and revalidates the unified page", async () => {
    const form = new FormData();
    form.set("key", "LEGAL_REVIEWER");
    form.set("name", "Legal reviewer");
    form.set("isActive", "on");
    form.append("actionKeys", "view");
    form.append("actionKeys", "approve");
    form.set("scopeGrants", "[]");

    const result = await saveCustomRole({}, form);

    expect(result).toEqual({ message: "Custom role saved." });
    expect(mocks.customRoleCreate).toHaveBeenCalledWith({
      data: { key: "LEGAL_REVIEWER", name: "Legal reviewer", isActive: true },
    });
    expect(mocks.customRolePermissionCreateMany).toHaveBeenCalledWith({
      data: [
        { roleId: "role-id", action: "view" },
        { roleId: "role-id", action: "approve" },
      ],
    });
    expect(mocks.logAudit).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: "config.custom_role_saved",
        entityId: "role-id",
      }),
    );
    expect(mocks.revalidate).toHaveBeenCalledWith("/admin/users");
  });

  it("rejects a non-configurator before writing", async () => {
    mocks.canManageUsers.mockReturnValue(false);

    await expect(saveDepartment({}, new FormData())).rejects.toThrow(
      "permission",
    );
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
});
