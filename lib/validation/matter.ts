import { z } from "zod";
import {
  optionalDateSchema,
  optionalIdSchema,
  optionalCroreSchema,
  optionalRupeesSchema,
  optionalTextSchema,
  requiredIdSchema,
  requiredRupeesSchema,
  requiredTextSchema,
} from "./shared";

export const MATTER_PRIORITIES = ["Low", "Medium", "High", "Critical"] as const;

export type MatterPriority = (typeof MATTER_PRIORITIES)[number];

function optionalPriority(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

export const matterCreateSchema = z
  .object({
    projectId: requiredIdSchema,
    claimTypeId: requiredIdSchema,
    subject: requiredTextSchema(500),
    description: optionalTextSchema(10_000),
    remarks: optionalTextSchema(4_000),
    priority: z.preprocess(
      optionalPriority,
      z.enum(MATTER_PRIORITIES).optional(),
    ),
    raisedById: requiredIdSchema,
    raisedAgainstId: requiredIdSchema,
    ownerUserId: optionalIdSchema,
    hoHandlerUserId: optionalIdSchema,
    dueDate: optionalDateSchema,
    // The canonical create field is `claimedAmountCrore`; the legacy name is
    // accepted so older saved form state and direct posts keep working.
    claimedAmountCrore: optionalCroreSchema,
    initialClaimedAmountCrore: optionalCroreSchema,
    approvedAmountCrore: optionalCroreSchema,
    receivedAmountCrore: optionalCroreSchema,
  })
  .superRefine((matter, context) => {
    if (matter.raisedById === matter.raisedAgainstId) {
      context.addIssue({
        code: "custom",
        path: ["raisedAgainstId"],
        message: "Raised by and raised against must be different parties.",
      });
    }

    const claimed =
      matter.claimedAmountCrore ?? matter.initialClaimedAmountCrore;
    if (claimed === undefined) {
      context.addIssue({
        code: "custom",
        path: ["claimedAmountCrore"],
        message: "This field is required.",
      });
      return;
    }

    const approved = matter.approvedAmountCrore ?? BigInt(0);
    const received = matter.receivedAmountCrore ?? BigInt(0);

    if (approved > claimed) {
      context.addIssue({
        code: "custom",
        path: ["approvedAmountCrore"],
        message: "Approved claim cannot exceed the claimed amount.",
      });
    }

    if (received > claimed) {
      context.addIssue({
        code: "custom",
        path: ["receivedAmountCrore"],
        message: "Received claim cannot exceed the claimed amount.",
      });
    }

    // Keep new claims consistent with the amount-revision rules: once an
    // approved amount is supplied, received cannot exceed it.
    if (matter.approvedAmountCrore !== undefined && received > approved) {
      context.addIssue({
        code: "custom",
        path: ["receivedAmountCrore"],
        message: "Received claim cannot exceed the approved claim.",
      });
    }
  });

export const matterFinancialsSchema = z
  .object({
    currentClaimedAmount: requiredRupeesSchema,
    approvedAmount: optionalRupeesSchema,
    rejectedAmount: optionalRupeesSchema,
    settledAmount: optionalRupeesSchema,
  })
  .superRefine((amounts, context) => {
    const approved = amounts.approvedAmount ?? BigInt(0);
    const rejected = amounts.rejectedAmount ?? BigInt(0);
    const settled = amounts.settledAmount ?? BigInt(0);

    if (approved > amounts.currentClaimedAmount) {
      context.addIssue({
        code: "custom",
        path: ["approvedAmount"],
        message: "Approved amount cannot exceed the current claimed amount.",
      });
    }

    if (approved + rejected > amounts.currentClaimedAmount) {
      context.addIssue({
        code: "custom",
        path: ["rejectedAmount"],
        message:
          "Approved and rejected amounts cannot exceed the current claimed amount.",
      });
    }

    if (settled > amounts.currentClaimedAmount) {
      context.addIssue({
        code: "custom",
        path: ["settledAmount"],
        message: "Received amount cannot exceed the claimed amount.",
      });
    } else if (
      amounts.approvedAmount !== undefined &&
      settled > amounts.approvedAmount
    ) {
      context.addIssue({
        code: "custom",
        path: ["settledAmount"],
        message: "Settled amount cannot exceed the approved amount.",
      });
    }
  });

export const amountRevisionSchema = z.object({
  field: z.enum([
    "currentClaimedAmount",
    "approvedAmount",
    "rejectedAmount",
    "settledAmount",
  ]),
  amount: requiredRupeesSchema,
  reason: requiredTextSchema(2_000),
});

export type MatterCreateInput = z.input<typeof matterCreateSchema>;
export type MatterCreate = z.output<typeof matterCreateSchema>;
export type MatterFinancialsInput = z.input<typeof matterFinancialsSchema>;
export type MatterFinancials = z.output<typeof matterFinancialsSchema>;
export type AmountRevisionInput = z.input<typeof amountRevisionSchema>;
