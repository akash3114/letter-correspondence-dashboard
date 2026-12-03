import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CurrentUser } from "@/lib/auth";

const MATTER_ID = "11111111-1111-4111-8111-111111111111";

const mocks = vi.hoisted(() => ({
  can: vi.fn(),
  scopeWhere: vi.fn(),
  logAudit: vi.fn(),
  getState: vi.fn(),
  isUuid: vi.fn(),
  transaction: vi.fn(),
  txFindFirst: vi.fn(),
  txUpdate: vi.fn(),
  txRevisionCreate: vi.fn(),
  findManyRevisions: vi.fn(),
}));

vi.mock("@/lib/authz", () => ({
  can: mocks.can,
  scopeWhere: mocks.scopeWhere,
}));
vi.mock("@/lib/audit", () => ({ logAudit: mocks.logAudit }));
vi.mock("@/lib/matters", () => ({
  getEditableMatterState: mocks.getState,
  isUuid: mocks.isUuid,
  CLOSED_MATTER_MESSAGE:
    "This claim is closed and read-only. Reopen it before making changes.",
}));
vi.mock("@/lib/db", () => ({
  db: {
    $transaction: mocks.transaction,
    amountRevision: { findMany: mocks.findManyRevisions },
  },
}));

import {
  isAmountField,
  listAmountRevisions,
  reviseAmount,
  validateAmountRules,
} from "@/lib/amount-revisions";

const user = {
  id: "user-id",
  username: "ho-user",
  displayName: "HO User",
  email: "ho@example.test",
  mustChangePassword: false,
  role: { key: "HO_USER", permissions: [] },
  scopeGrants: [],
} as unknown as CurrentUser;

function transactionClient() {
  return {
    matter: { findFirst: mocks.txFindFirst, update: mocks.txUpdate },
    amountRevision: { create: mocks.txRevisionCreate },
  };
}

function openState() {
  return {
    id: MATTER_ID,
    number: "NH48-2026-0001",
    entityId: "entity",
    projectId: "project",
    claimTypeId: "claim-type",
    statusId: "status",
    status: { name: "Open", category: "OPEN" },
    closedAt: null,
    version: 3,
  };
}

function openAmounts() {
  return {
    id: MATTER_ID,
    version: 3,
    status: { category: "OPEN" },
    currentClaimedAmount: BigInt("100000000"),
    approvedAmount: BigInt("0"),
    rejectedAmount: BigInt("0"),
    settledAmount: BigInt("0"),
  };
}

describe("amount validation rules", () => {
  const current = {
    currentClaimedAmount: BigInt(100),
    approvedAmount: BigInt(40),
    rejectedAmount: BigInt(10),
    settledAmount: BigInt(20),
  };

  it("accepts a claimed-amount revision and valid amounts", () => {
    expect(isAmountField("settledAmount")).toBe(true);
    expect(isAmountField("notAField")).toBe(false);
    expect(
      validateAmountRules(current, "currentClaimedAmount", BigInt(150)),
    ).toBeUndefined();
    expect(
      validateAmountRules(current, "settledAmount", BigInt(20)),
    ).toBeUndefined();
  });

  it("rejects negative and inconsistent amounts", () => {
    expect(validateAmountRules(current, "approvedAmount", BigInt(-1))).toMatch(
      /negative/,
    );
    expect(validateAmountRules(current, "approvedAmount", BigInt(101))).toMatch(
      /Approved amount cannot exceed/,
    );
    expect(validateAmountRules(current, "approvedAmount", BigInt(95))).toMatch(
      /Approved and rejected/,
    );
    expect(validateAmountRules(current, "settledAmount", BigInt(41))).toMatch(
      /Settled amount cannot exceed/,
    );
  });

  it("keeps the claimed-minus-received balance non-negative", () => {
    expect(validateAmountRules(current, "settledAmount", BigInt(101))).toMatch(
      /Received amount cannot exceed the claimed amount/,
    );
    expect(
      validateAmountRules(
        { ...current, approvedAmount: BigInt(0), settledAmount: BigInt(20) },
        "currentClaimedAmount",
        BigInt(15),
      ),
    ).toMatch(/Received amount cannot exceed the claimed amount/);
  });
});

describe("reviseAmount", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.can.mockReturnValue(true);
    mocks.scopeWhere.mockReturnValue({ projectId: "project" });
    mocks.isUuid.mockReturnValue(true);
    mocks.getState.mockResolvedValue(openState());
    mocks.txFindFirst.mockResolvedValue(openAmounts());
    mocks.txUpdate.mockResolvedValue({ count: 1 });
    mocks.txRevisionCreate.mockResolvedValue({ id: "revision" });
    mocks.transaction.mockImplementation((fn) => fn(transactionClient()));
  });

  it("requires a trimmed reason before touching the database", async () => {
    const result = await reviseAmount(user, MATTER_ID, {
      field: "approvedAmount",
      valueCrore: "1.5",
      reason: "   ",
    });

    expect(result).toEqual({
      ok: false,
      message: expect.stringMatching(/reason/),
    });
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("rejects a closed matter", async () => {
    mocks.getState.mockResolvedValue({
      ...openState(),
      status: { name: "Closed", category: "CLOSED" },
      closedAt: new Date("2026-02-01T00:00:00.000Z"),
    });

    const result = await reviseAmount(user, MATTER_ID, {
      field: "approvedAmount",
      valueCrore: "1.5",
      reason: "Approved by HO",
    });

    expect(result.ok).toBe(false);
    if (result.ok)
      throw new Error("Expected the closed matter to be rejected.");
    expect(result.message).toMatch(/closed/i);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("rejects a stale version without writing", async () => {
    mocks.txFindFirst.mockResolvedValue({ ...openAmounts(), version: 4 });

    const result = await reviseAmount(user, MATTER_ID, {
      field: "approvedAmount",
      valueCrore: "1.5",
      reason: "Approved by HO",
    });

    expect(result.ok).toBe(false);
    if (result.ok)
      throw new Error("Expected the stale version to be rejected.");
    expect(result.message).toMatch(/changed/i);
    expect(mocks.txUpdate).not.toHaveBeenCalled();
    expect(mocks.txRevisionCreate).not.toHaveBeenCalled();
    expect(mocks.logAudit).not.toHaveBeenCalled();
  });

  it("writes the update, revision and audit event in one scoped transaction", async () => {
    const result = await reviseAmount(user, MATTER_ID, {
      field: "approvedAmount",
      valueCrore: "1.5",
      reason: "  Approved by HO  ",
    });

    expect(result).toEqual({ ok: true });
    expect(mocks.scopeWhere).toHaveBeenCalledWith(user, "view");
    expect(mocks.txFindFirst).toHaveBeenCalledWith({
      where: {
        AND: [{ id: MATTER_ID }, { projectId: "project" }],
      },
      select: expect.objectContaining({ version: true }),
    });
    expect(mocks.txUpdate).toHaveBeenCalledWith({
      where: { id: MATTER_ID, version: 3 },
      data: {
        approvedAmount: BigInt("15000000"),
        version: { increment: 1 },
        updatedBy: user.id,
      },
    });
    expect(mocks.txRevisionCreate).toHaveBeenCalledWith({
      data: {
        matterId: MATTER_ID,
        field: "approvedAmount",
        oldValue: BigInt(0),
        newValue: BigInt("15000000"),
        reason: "Approved by HO",
        userId: user.id,
      },
    });
    expect(mocks.logAudit).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: "amount.revised",
        entityType: "Matter",
        entityId: MATTER_ID,
      }),
    );
  });
});

describe("listAmountRevisions", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.scopeWhere.mockReturnValue({ projectId: "project" });
    mocks.isUuid.mockReturnValue(true);
  });

  it("returns scoped history with money serialised as strings", async () => {
    mocks.findManyRevisions.mockResolvedValue([
      {
        id: "revision-1",
        field: "approvedAmount",
        oldValue: BigInt(0),
        newValue: BigInt("15000000"),
        reason: "Approved by HO",
        at: new Date("2026-02-01T00:00:00.000Z"),
        user: { displayName: "HO User" },
      },
    ]);

    const revisions = await listAmountRevisions(user, MATTER_ID);

    expect(mocks.scopeWhere).toHaveBeenCalledWith(user, "view");
    expect(mocks.findManyRevisions).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { matterId: MATTER_ID, matter: { projectId: "project" } },
        orderBy: { at: "desc" },
      }),
    );
    expect(revisions[0]).toEqual({
      id: "revision-1",
      field: "approvedAmount",
      oldValue: "0",
      newValue: "15000000",
      reason: "Approved by HO",
      at: "2026-02-01T00:00:00.000Z",
      actor: "HO User",
    });
  });
});
