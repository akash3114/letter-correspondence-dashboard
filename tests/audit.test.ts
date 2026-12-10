import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Action, RoleKey } from "@/generated/prisma/client";
import type { CurrentUser } from "@/lib/auth";

const mocks = vi.hoisted(() => ({
  can: vi.fn(),
  canAny: vi.fn(),
  scopeWhere: vi.fn(),
  matterFindMany: vi.fn(),
  auditFindMany: vi.fn(),
  auditCount: vi.fn(),
}));

vi.mock("@/lib/authz", () => ({
  can: mocks.can,
  canAny: mocks.canAny,
  scopeWhere: mocks.scopeWhere,
}));

vi.mock("@/lib/db", () => ({
  db: {
    matter: { findMany: mocks.matterFindMany },
    auditEvent: { findMany: mocks.auditFindMany, count: mocks.auditCount },
  },
}));

import { listAuditEvents } from "@/lib/audit";

function viewer(role: RoleKey = "HO_USER"): CurrentUser {
  return {
    id: "viewer-1",
    username: "viewer",
    displayName: "Viewer",
    email: null,
    authSource: "LOCAL",
    mustChangePassword: false,
    role: {
      id: `role-${role}`,
      key: role,
      name: role,
      permissions: [
        { action: "view" as Action },
        { action: "view_audit" as Action },
      ],
    },
    scopeGrants: [],
  };
}

function auditRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "audit-1",
    at: new Date("2026-01-01T05:00:00.000Z"),
    userId: "user-1",
    action: "workflow.transition",
    entityType: "Matter",
    entityId: "matter-1",
    before: { statusId: "status-open", amount: 100n },
    after: {
      statusId: "status-closed",
      amounts: { approved: 250000n },
      when: new Date("2026-01-01T00:00:00.000Z"),
    },
    meta: { actionKey: "close" },
    user: { username: "pm", displayName: "Project Manager" },
    ...overrides,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.can.mockReturnValue(true);
  mocks.canAny.mockReturnValue(true);
  mocks.scopeWhere.mockImplementation((_user: CurrentUser, action: string) =>
    action === "view_audit"
      ? { claimTypeId: "type-1" }
      : { projectId: "project-1" },
  );
  mocks.matterFindMany.mockResolvedValue([{ id: "matter-1" }]);
  mocks.auditFindMany.mockResolvedValue([auditRow()]);
  mocks.auditCount.mockResolvedValue(1);
});

const AUTH_AUDIT_VOCABULARY = [
  "auth.login.failed",
  "auth.login.locked",
  "auth.login.succeeded",
  "auth.logout",
  "auth.password.changed",
] as const;

const USER_AUDIT_VOCABULARY = [
  "user.created",
  "user.updated",
  "user.password_reset",
  "user.seeded",
] as const;

function source(relativePath: string) {
  return readFileSync(new URL(relativePath, import.meta.url), "utf8");
}

function auditActions(file: string) {
  return [...source(file).matchAll(/action:\s*"([^"]+)"/g)].map(
    (match) => match[1],
  );
}

describe("audit vocabulary", () => {
  it("writes only approved authentication and user lifecycle actions", () => {
    const files = [
      "../lib/auth/index.ts",
      "../app/(workspace)/admin/users/actions.ts",
      "../prisma/seed/seed.ts",
    ];
    const allowed: string[] = [
      ...AUTH_AUDIT_VOCABULARY,
      ...USER_AUDIT_VOCABULARY,
    ];

    for (const file of files) {
      const actions = auditActions(file);
      expect(actions.length, file).toBeGreaterThan(0);
      for (const action of actions) {
        const existingFamily =
          action.startsWith("user.") || action.startsWith("role.");
        expect(
          existingFamily || allowed.includes(action),
          `${file}: ${action}`,
        ).toBe(true);
      }
    }
  });

  it("keeps every auth and user lifecycle action name byte-identical", () => {
    const authSource = source("../lib/auth/index.ts");
    const adminSource = source("../app/(workspace)/admin/users/actions.ts");
    const seedSource = source("../prisma/seed/seed.ts");

    for (const action of AUTH_AUDIT_VOCABULARY) {
      expect(authSource).toContain(`action: "${action}"`);
    }
    for (const action of [
      "user.created",
      "user.updated",
      "user.password_reset",
    ]) {
      expect(adminSource).toContain(`action: "${action}"`);
    }
    expect(seedSource).toContain('action: "user.seeded"');
  });
});

describe("listAuditEvents", () => {
  it("refuses users without view_audit before touching the database", async () => {
    mocks.canAny.mockReturnValue(false);

    await expect(listAuditEvents(viewer())).rejects.toThrow(/permission/i);
    expect(mocks.canAny).toHaveBeenCalledWith(expect.anything(), "view_audit");
    expect(mocks.matterFindMany).not.toHaveBeenCalled();
    expect(mocks.auditFindMany).not.toHaveBeenCalled();
  });

  it("scopes matter events to matters the user may view and audit", async () => {
    // Scoped auditor: no unscoped view_audit grant, so no global events.
    mocks.can.mockReturnValue(false);
    const result = await listAuditEvents(viewer(), {
      action: "workflow.transition",
    });

    expect(result.total).toBe(1);
    expect(mocks.scopeWhere).toHaveBeenCalledWith(
      expect.anything(),
      "view_audit",
    );
    expect(mocks.matterFindMany).toHaveBeenCalledWith({
      where: {
        AND: [{ projectId: "project-1" }, { claimTypeId: "type-1" }],
      },
      select: { id: true },
    });
    const where = mocks.auditFindMany.mock.calls[0][0].where;
    expect(where.AND[0]).toEqual({
      entityType: "Matter",
      entityId: { in: ["matter-1"] },
    });
    expect(where.AND[1]).toEqual({ action: "workflow.transition" });
    expect(JSON.stringify(where)).not.toContain("not");
  });

  it("hides global events from users without an unscoped audit grant", async () => {
    mocks.can.mockReturnValue(false);
    mocks.matterFindMany.mockResolvedValue([]);

    await listAuditEvents(viewer());

    expect(mocks.can).toHaveBeenCalledWith(expect.anything(), "view_audit");
    const where = mocks.auditFindMany.mock.calls[0][0].where;
    expect(where.AND[0]).toEqual({
      entityType: "Matter",
      entityId: { in: [] },
    });
  });

  it("allows unscoped audit holders (including Super Admins) to see global events", async () => {
    await listAuditEvents(viewer("SUPER_ADMIN"));

    const where = mocks.auditFindMany.mock.calls[0][0].where;
    expect(where.AND[0]).toEqual({
      OR: [
        { entityType: "Matter", entityId: { in: ["matter-1"] } },
        { entityType: { not: "Matter" } },
      ],
    });
  });

  it("serializes bigints in before/after payloads as decimal strings", async () => {
    const result = await listAuditEvents(viewer());

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].before).toEqual({
      statusId: "status-open",
      amount: "100",
    });
    expect(result.rows[0].after).toEqual({
      statusId: "status-closed",
      amounts: { approved: "250000" },
      when: "2026-01-01T00:00:00.000Z",
    });
    expect(result.rows[0].user).toEqual({
      username: "pm",
      displayName: "Project Manager",
    });
  });

  it("applies filters and clamps pagination", async () => {
    const from = new Date("2026-01-01T00:00:00.000Z");
    const to = new Date("2026-01-02T00:00:00.000Z");
    const result = await listAuditEvents(viewer(), {
      entityType: "Matter",
      entityId: "matter-1",
      userId: "user-1",
      from,
      to,
      page: 3,
      pageSize: 500,
    });

    expect(result.page).toBe(3);
    expect(result.pageSize).toBe(100);
    const query = mocks.auditFindMany.mock.calls[0][0];
    expect(query.skip).toBe(200);
    expect(query.take).toBe(100);
    expect(query.where.AND).toEqual(
      expect.arrayContaining([
        { entityType: "Matter" },
        { entityId: "matter-1" },
        { userId: "user-1" },
        { at: { gte: from } },
        { at: { lte: to } },
      ]),
    );
    expect(mocks.auditCount).toHaveBeenCalledWith({ where: query.where });
  });
});
