import { z } from "zod";
import {
  optionalDateSchema,
  optionalIdSchema,
  optionalRupeesSchema,
  optionalTextSchema,
  requiredCroreSchema,
  requiredIdSchema,
  requiredRupeesSchema,
  requiredTextSchema,
} from "./shared";

export const matterCreateSchema = z
  .object({
    projectId: requiredIdSchema,
    claimTypeId: requiredIdSchema,
    subject: requiredTextSchema(500),
    description: optionalTextSchema(10_000),
    remarks: optionalTextSchema(4_000),
    priority: optionalTextSchema(32),
    raisedById: requiredIdSchema,
    raisedAgainstId: requiredIdSchema,
    ownerUserId: optionalIdSchema,
    hoHandlerUserId: optionalIdSchema,
    dueDate: optionalDateSchema,
    initialClaimedAmountCrore: requiredCroreSchema,
  })
  .superRefine((matter, context) => {
    if (matter.raisedById === matter.raisedAgainstId) {
      context.addIssue({
        code: "custom",
        path: ["raisedAgainstId"],
        message: "Raised by and raised against must be different parties.",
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

    if (settled > approved) {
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
