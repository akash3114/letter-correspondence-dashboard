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

import { listAuditEvents, logAudit } from "@/lib/audit";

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
    action: "audit.test",
    entityType: "Matter",
    entityId: "matter-1",
    before: null,
    after: null,
    meta: null,
    user: { username: "pm", displayName: "Project Manager" },
    ...overrides,
  };
}

function setRows(...payloads: Record<string, unknown>[]) {
  mocks.auditFindMany.mockResolvedValue(payloads.map((row) => auditRow(row)));
}

function asRecord(value: unknown): Record<string, unknown> {
  return value as Record<string, unknown>;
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

describe("audit viewer redaction and bounds", () => {
  it("redacts sensitive keys case-insensitively in before, after and meta", async () => {
    const secrets = {
      password: "pw-plaintext-9f2c",
      apiKey: "apikey-plaintext-b7e1",
      authorization: "authorization-plaintext-c4d8",
      nestedToken: "token-plaintext-e3a6",
      nestedHash: "hash-plaintext-f1b9",
      cookie: "cookie-plaintext-a2d4",
      secretObject: "secret-object-plaintext-d5e7",
      metaApiKey: "x-api-key-plaintext-8073",
      metaAuth: "meta-auth-plaintext-61be",
    };

    setRows({
      before: {
        password: secrets.password,
        ApiKey: secrets.apiKey,
        nested: {
          Authorization: secrets.authorization,
          items: [
            { token: secrets.nestedToken, label: "keep-1" },
            { hash: secrets.nestedHash, label: "keep-2" },
          ],
        },
      },
      after: {
        cookie: secrets.cookie,
        secret: {
          password: secrets.secretObject,
          inner: [secrets.nestedHash],
        },
        safeField: "safe-after",
      },
      meta: {
        "x-api-key": secrets.metaApiKey,
        AUTHORIZATION: secrets.metaAuth,
        note: "safe-meta",
      },
    });

    const { rows } = await listAuditEvents(viewer(), {});
    const row = rows[0];
    const serialized = JSON.stringify(row);

    expect(row.before).toEqual({
      password: "[REDACTED]",
      ApiKey: "[REDACTED]",
      nested: {
        Authorization: "[REDACTED]",
        items: [
          { token: "[REDACTED]", label: "keep-1" },
          { hash: "[REDACTED]", label: "keep-2" },
        ],
      },
    });
    expect(row.after).toEqual({
      cookie: "[REDACTED]",
      secret: "[REDACTED]",
      safeField: "safe-after",
    });
    expect(row.meta).toEqual({
      "x-api-key": "[REDACTED]",
      AUTHORIZATION: "[REDACTED]",
      note: "safe-meta",
    });

    expect(serialized).toContain("[REDACTED]");
    for (const secret of Object.values(secrets)) {
      expect(serialized).not.toContain(secret);
    }
  });

  it("preserves non-sensitive nested data alongside redacted keys", async () => {
    setRows({
      before: {
        password: "pw",
        status: "open",
        nested: {
          token: "tok",
          amount: 42,
          tags: ["a", "b"],
          deeper: { flag: true, secret: "shh" },
        },
      },
    });

    const { rows } = await listAuditEvents(viewer(), {});

    expect(rows[0].before).toEqual({
      password: "[REDACTED]",
      status: "open",
      nested: {
        token: "[REDACTED]",
        amount: 42,
        tags: ["a", "b"],
        deeper: { flag: true, secret: "[REDACTED]" },
      },
    });
  });

  it("truncates strings longer than 2000 characters", async () => {
    setRows({ after: { note: "x".repeat(2_100) } });

    const { rows } = await listAuditEvents(viewer(), {});

    expect(rows[0].after).toEqual({
      note: `${"x".repeat(2_000)}[Truncated]`,
    });
  });

  it("truncates arrays over 100 items and objects over 100 keys", async () => {
    const list = Array.from({ length: 105 }, (_, i) => `item-${i}`);
    const record: Record<string, number> = {};
    for (let i = 0; i < 105; i += 1) record[`k${i}`] = i;

    setRows({ before: { list }, meta: { record } });

    const { rows } = await listAuditEvents(viewer(), {});
    const listResult = asRecord(rows[0].before).list as unknown[];
    const recordResult = asRecord(asRecord(rows[0].meta).record);

    expect(listResult).toHaveLength(101);
    expect(listResult.slice(0, 100)).toEqual(
      Array.from({ length: 100 }, (_, i) => `item-${i}`),
    );
    expect(listResult[100]).toBe("[Truncated]");

    expect(Object.keys(recordResult)).toHaveLength(101);
    expect(recordResult.k0).toBe(0);
    expect(recordResult.k99).toBe(99);
    expect(recordResult).not.toHaveProperty("k100");
    expect(recordResult.__truncated__).toBe("[Truncated]");
  });

  it("applies the depth limit without throwing", async () => {
    let deep: unknown = "leaf-value";
    for (let i = 0; i < 15; i += 1) deep = { next: deep };
    setRows({ before: { root: deep } });

    const { rows } = await listAuditEvents(viewer(), {});
    const before = rows[0].before;

    expect(before).not.toBeNull();
    expect(() => JSON.stringify(before)).not.toThrow();
    expect(JSON.stringify(before)).toContain("[Truncated]");
    expect(JSON.stringify(before)).not.toContain("leaf-value");
  });

  it("preserves bigint, Date, non-finite number and circular handling", async () => {
    const circular: Record<string, unknown> = { name: "root" };
    circular.self = circular;
    setRows({
      before: {
        amount: 123n,
        when: new Date("2026-02-03T04:05:06.000Z"),
        notANumber: Number.NaN,
        infinity: Number.POSITIVE_INFINITY,
        ref: circular,
      },
    });

    const { rows } = await listAuditEvents(viewer(), {});

    expect(rows[0].before).toEqual({
      amount: "123",
      when: "2026-02-03T04:05:06.000Z",
      notANumber: "NaN",
      infinity: "Infinity",
      ref: { name: "root", self: "[Circular]" },
    });
  });

  it("maps null and undefined payloads to null", async () => {
    setRows({ before: null, after: undefined, meta: null });

    const { rows } = await listAuditEvents(viewer(), {});

    expect(rows[0].before).toBeNull();
    expect(rows[0].after).toBeNull();
    expect(rows[0].meta).toBeNull();
  });
});

describe("logAudit persistence", () => {
  it("passes raw payloads through unchanged, including sensitive keys", () => {
    const create = vi.fn();
    const tx = { auditEvent: { create } };
    const event = {
      userId: "user-1",
      action: "auth.login",
      entityType: "User",
      entityId: "user-1",
      before: { password: "raw-password-value" },
      after: {
        token: "raw-token-value",
        nested: { secret: "raw-secret-value" },
      },
      ip: "127.0.0.1",
      meta: { apiKey: "raw-api-key-value", note: "raw-note" },
    };

    logAudit(tx as unknown as Parameters<typeof logAudit>[0], event);

    expect(create).toHaveBeenCalledTimes(1);
    const data = create.mock.calls[0][0].data;
    expect(data).toEqual({
      userId: "user-1",
      action: "auth.login",
      entityType: "User",
      entityId: "user-1",
      before: { password: "raw-password-value" },
      after: {
        token: "raw-token-value",
        nested: { secret: "raw-secret-value" },
      },
      ip: "127.0.0.1",
      meta: { apiKey: "raw-api-key-value", note: "raw-note" },
    });
    expect(data.before).toBe(event.before);
    expect(data.after).toBe(event.after);
    expect(data.meta).toBe(event.meta);
    expect(JSON.stringify(data)).toContain("raw-password-value");
    expect(JSON.stringify(data)).toContain("raw-token-value");
    expect(JSON.stringify(data)).toContain("raw-api-key-value");
  });
});
