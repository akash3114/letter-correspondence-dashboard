import { describe, expect, it } from "vitest";
import {
  amountRevisionSchema,
  matterCreateSchema,
  matterFinancialsSchema,
} from "./matter";

const validMatter = {
  projectId: "project-1",
  claimTypeId: "claim-type-1",
  subject: "Bridge repair claim",
  description: "",
  remarks: "",
  priority: "High",
  raisedById: "party-1",
  raisedAgainstId: "party-2",
  ownerUserId: "",
  hoHandlerUserId: "",
  dueDate: "",
  initialClaimedAmountCrore: "1.25",
};

describe("matter validation", () => {
  it("normalizes optional fields and converts crore input to rupees", () => {
    const result = matterCreateSchema.parse(validMatter);

    expect(result.initialClaimedAmountCrore).toBe(BigInt(12_500_000));
    expect(result.description).toBeUndefined();
    expect(result.ownerUserId).toBeUndefined();
    expect(result.dueDate).toBeUndefined();
  });

  it("requires raised-by and raised-against parties to differ", () => {
    const result = matterCreateSchema.safeParse({
      ...validMatter,
      raisedAgainstId: validMatter.raisedById,
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["raisedAgainstId"]);
    }
  });

  it("rejects invalid calendar dates and negative amounts", () => {
    expect(
      matterCreateSchema.safeParse({
        ...validMatter,
        dueDate: "2026-02-31",
      }).success,
    ).toBe(false);
    expect(
      matterCreateSchema.safeParse({
        ...validMatter,
        initialClaimedAmountCrore: "-1",
      }).success,
    ).toBe(false);
  });

  it("enforces claimed, approved, rejected, and settled amount rules", () => {
    const result = matterFinancialsSchema.safeParse({
      currentClaimedAmount: "1000",
      approvedAmount: "800",
      rejectedAmount: "300",
      settledAmount: "900",
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.map((issue) => issue.path)).toEqual([
        ["rejectedAmount"],
        ["settledAmount"],
      ]);
    }
  });

  it("requires a reason for amount revisions", () => {
    expect(
      amountRevisionSchema.safeParse({
        field: "currentClaimedAmount",
        amount: "20",
        reason: "   ",
      }).success,
    ).toBe(false);
  });
});
