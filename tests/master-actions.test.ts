import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  can: vi.fn(),
  logAudit: vi.fn(),
  create: vi.fn(),
  transaction: vi.fn(),
  revalidate: vi.fn(),
  redirect: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireUser: mocks.requireUser }));
vi.mock("@/lib/authz", () => ({ can: mocks.can }));
vi.mock("@/lib/audit", () => ({ logAudit: mocks.logAudit }));
vi.mock("@/lib/db", () => ({ db: { $transaction: mocks.transaction } }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));

import { saveMaster } from "@/app/(workspace)/admin/masters/actions";

describe("master data actions", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireUser.mockResolvedValue({
      id: "admin",
      role: { key: "SUPER_ADMIN" },
    });
    mocks.can.mockReturnValue(true);
    mocks.transaction.mockImplementation((fn) =>
      fn({ entity: { create: mocks.create } }),
    );
    mocks.create.mockResolvedValue({
      id: "new-id",
      name: "Example",
      code: "EX",
      isActive: true,
    });
  });

  it("creates and audits a valid entity in the same transaction", async () => {
    const form = new FormData();
    form.set("kind", "entities");
    form.set("name", " Example ");
    form.set("code", "EX");
    form.set("isActive", "on");
    await saveMaster({}, form);
    expect(mocks.create).toHaveBeenCalledWith({
      data: { name: "Example", code: "EX", isActive: true },
    });
    expect(mocks.logAudit).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: "master.created", entityId: "new-id" }),
    );
    expect(mocks.redirect).toHaveBeenCalledWith(
      "/admin/masters/entities?saved=1",
    );
  });

  it("does not write invalid data and preserves submitted values", async () => {
    const form = new FormData();
    form.set("kind", "entities");
    form.set("name", "Example");
    form.set("code", " ");
    const result = await saveMaster({}, form);
    expect(result.errors?.code).toBeDefined();
    expect(result.values?.name).toBe("Example");
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("rejects a user without configuration access before writing", async () => {
    mocks.can.mockReturnValue(false);
    await expect(saveMaster({}, new FormData())).rejects.toThrow("permission");
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
});
