import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Action, RoleKey } from "@/generated/prisma/client";

const mocks = vi.hoisted(() => ({
  userFindMany: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: { user: { findMany: mocks.userFindMany } },
}));

import { resolveMatterAssignments } from "@/lib/matter-assignments";

type Grant = {
  effect: "ALLOW" | "DENY";
  entityId: string | null;
  projectId: string | null;
  claimTypeId: string | null;
  actions: Action[];
};

type CandidateRow = {
  id: string;
  displayName: string;
  active?: boolean;
  role: { key: RoleKey; permissions: { action: Action }[] };
  scopeGrants: Grant[];
  customRole: {
    id: string;
    isActive: boolean;
    permissions: { action: Action }[];
    scopeGrants: Grant[];
  } | null;
};

const scope = {
  entityId: "entity-a",
  projectId: "project-a",
  claimTypeId: "type-a",
};

const ID = {
  owner: "11111111-1111-4111-8111-111111111111",
  ho: "22222222-2222-4222-8222-222222222222",
};

function grant(overrides: Partial<Grant> = {}): Grant {
  return {
    effect: "ALLOW",
    entityId: null,
    projectId: null,
    claimTypeId: null,
    actions: ["verify"],
    ...overrides,
  };
}

function candidate(
  id: string,
  roleKey: RoleKey,
  permissions: Action[],
  overrides: Partial<CandidateRow> = {},
): CandidateRow {
  return {
    id,
    displayName: id,
    role: {
      key: roleKey,
      permissions: permissions.map((action) => ({ action })),
    },
    scopeGrants: [],
    customRole: null,
    ...overrides,
  };
}

function mockActiveUsers(rows: CandidateRow[]) {
  mocks.userFindMany.mockImplementation(
    async ({
      where,
    }: {
      where: { id: { in: string[] }; isActive?: boolean };
    }) =>
      rows.filter(
        (row) =>
          where.id.in.includes(row.id) &&
          (where.isActive !== true || row.active !== false),
      ),
  );
}

describe("resolveMatterAssignments", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.userFindMany.mockResolvedValue([]);
  });

  it("keeps every optional assignment empty when none is posted", async () => {
    const result = await resolveMatterAssignments(
      {
        priority: undefined,
        ownerUserId: undefined,
        hoHandlerUserId: undefined,
        dueDate: undefined,
      },
      scope,
    );

    expect(result).toEqual({
      ok: true,
      priority: null,
      ownerUserId: null,
      hoHandlerUserId: null,
      dueDate: null,
    });
    expect(mocks.userFindMany).not.toHaveBeenCalled();
  });

  it("resolves an active owner and a scoped eligible HO handler", async () => {
    mockActiveUsers([
      candidate(ID.owner, "PROJECT_MANAGER", ["view"]),
      candidate(ID.ho, "HO_USER", ["verify"], {
        scopeGrants: [grant({ projectId: "project-a" })],
      }),
    ]);

    const result = await resolveMatterAssignments(
      {
        priority: "High",
        ownerUserId: ID.owner,
        hoHandlerUserId: ID.ho,
        dueDate: "2026-02-01",
      },
      scope,
    );

    expect(result).toEqual({
      ok: true,
      priority: "High",
      ownerUserId: ID.owner,
      hoHandlerUserId: ID.ho,
      dueDate: new Date("2026-02-01T00:00:00.000Z"),
    });
    expect(mocks.userFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: { in: [ID.owner, ID.ho] },
          isActive: true,
        },
      }),
    );
  });

  it("rejects an inactive owner", async () => {
    mockActiveUsers([
      candidate(ID.owner, "PROJECT_MANAGER", ["view"], { active: false }),
    ]);

    const result = await resolveMatterAssignments(
      { ownerUserId: ID.owner },
      scope,
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.fieldErrors.ownerUserId).toMatch(/active owner/i);
    }
  });

  it("rejects an inactive HO handler", async () => {
    mockActiveUsers([
      candidate(ID.ho, "HO_USER", ["verify"], {
        active: false,
        scopeGrants: [grant({ projectId: "project-a" })],
      }),
    ]);

    const result = await resolveMatterAssignments(
      { hoHandlerUserId: ID.ho },
      scope,
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.fieldErrors.hoHandlerUserId).toMatch(/active/i);
    }
  });

  it("rejects an HO_USER whose verify grant does not cover the matter scope", async () => {
    mockActiveUsers([
      candidate(ID.ho, "HO_USER", ["verify"], {
        scopeGrants: [grant({ projectId: "project-b" })],
      }),
    ]);

    const result = await resolveMatterAssignments(
      { hoHandlerUserId: ID.ho },
      scope,
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.fieldErrors.hoHandlerUserId).toMatch(/verify/i);
    }
  });

  it("accepts a verify grant supplied by an active custom role", async () => {
    mockActiveUsers([
      candidate(ID.ho, "PROJECT_MANAGER", ["view"], {
        customRole: {
          id: "custom-verifier",
          isActive: true,
          permissions: [{ action: "verify" }],
          scopeGrants: [grant({ projectId: "project-a" })],
        },
      }),
    ]);

    const result = await resolveMatterAssignments(
      { hoHandlerUserId: ID.ho },
      scope,
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.hoHandlerUserId).toBe(ID.ho);
    }
  });

  it("lets a matching verify deny override an allow", async () => {
    mockActiveUsers([
      candidate(ID.ho, "HO_USER", ["verify"], {
        scopeGrants: [
          grant({ projectId: "project-a" }),
          grant({ effect: "DENY", projectId: "project-a" }),
        ],
      }),
    ]);

    const result = await resolveMatterAssignments(
      { hoHandlerUserId: ID.ho },
      scope,
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.fieldErrors.hoHandlerUserId).toMatch(/verify/i);
    }
  });

  it("rejects malformed user IDs without querying the database", async () => {
    mocks.userFindMany.mockRejectedValue(
      new Error("invalid input syntax for type uuid"),
    );

    const result = await resolveMatterAssignments(
      { ownerUserId: "not-a-uuid", hoHandlerUserId: "also-not-a-uuid" },
      scope,
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.fieldErrors.ownerUserId).toMatch(/active owner/i);
      expect(result.fieldErrors.hoHandlerUserId).toMatch(/active/i);
    }
    expect(mocks.userFindMany).not.toHaveBeenCalled();
  });

  it("rejects an impossible calendar due date instead of rolling it over", async () => {
    const result = await resolveMatterAssignments(
      { dueDate: "2026-02-31" },
      scope,
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.fieldErrors.dueDate).toBeDefined();
    }
    expect(mocks.userFindMany).not.toHaveBeenCalled();
  });

  it("rejects a custom-role verify grant outside the matter scope", async () => {
    mockActiveUsers([
      candidate(ID.ho, "PROJECT_MANAGER", ["view"], {
        customRole: {
          id: "custom-verifier",
          isActive: true,
          permissions: [{ action: "verify" }],
          scopeGrants: [grant({ projectId: "project-b" })],
        },
      }),
    ]);

    const result = await resolveMatterAssignments(
      { hoHandlerUserId: ID.ho },
      scope,
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.fieldErrors.hoHandlerUserId).toMatch(/verify/i);
    }
  });

  it("lets a custom-role verify deny override a matching allow", async () => {
    mockActiveUsers([
      candidate(ID.ho, "PROJECT_MANAGER", ["view"], {
        customRole: {
          id: "custom-verifier",
          isActive: true,
          permissions: [{ action: "verify" }],
          scopeGrants: [
            grant({ projectId: "project-a" }),
            grant({ effect: "DENY", projectId: "project-a" }),
          ],
        },
      }),
    ]);

    const result = await resolveMatterAssignments(
      { hoHandlerUserId: ID.ho },
      scope,
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.fieldErrors.hoHandlerUserId).toMatch(/verify/i);
    }
  });

  it("ignores an inactive custom role when checking HO eligibility", async () => {
    mockActiveUsers([
      candidate(ID.ho, "PROJECT_MANAGER", ["view"], {
        customRole: {
          id: "custom-verifier",
          isActive: false,
          permissions: [{ action: "verify" }],
          scopeGrants: [grant({ projectId: "project-a" })],
        },
      }),
    ]);

    const result = await resolveMatterAssignments(
      { hoHandlerUserId: ID.ho },
      scope,
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.fieldErrors.hoHandlerUserId).toMatch(/verify/i);
    }
  });

  it("rejects a matching ALLOW grant that does not include verify", async () => {
    mockActiveUsers([
      candidate(ID.ho, "PROJECT_MANAGER", ["view"], {
        scopeGrants: [
          grant({ projectId: "project-a", actions: ["view"] as Action[] }),
        ],
      }),
    ]);

    const result = await resolveMatterAssignments(
      { hoHandlerUserId: ID.ho },
      scope,
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.fieldErrors.hoHandlerUserId).toMatch(/verify/i);
    }
  });

  it("rejects an unsupported priority without reading users", async () => {
    const result = await resolveMatterAssignments(
      { priority: "Urgent" },
      scope,
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.fieldErrors.priority).toBeDefined();
    }
    expect(mocks.userFindMany).not.toHaveBeenCalled();
  });
});
