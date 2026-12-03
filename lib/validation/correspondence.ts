import { z } from "zod";
import {
  optionalCroreSchema,
  optionalTextSchema,
  requiredDateSchema,
  requiredIdSchema,
  requiredTextSchema,
} from "./shared";

export const correspondenceSchema = z
  .object({
    direction: z.enum(["INCOMING", "OUTGOING"], "Choose incoming or outgoing."),
    letterTypeId: requiredIdSchema,
    referenceNo: requiredTextSchema(200),
    letterDate: requiredDateSchema,
    receivedSentDate: requiredDateSchema,
    fromPartyId: requiredIdSchema,
    toPartyId: requiredIdSchema,
    subject: requiredTextSchema(500),
    summary: requiredTextSchema(5_000),
    remarks: optionalTextSchema(4_000),
    statedAmountCrore: optionalCroreSchema,
    referencedCorrespondenceIds: z.array(requiredIdSchema).max(100),
  })
  .superRefine((correspondence, context) => {
    if (correspondence.fromPartyId === correspondence.toPartyId) {
      context.addIssue({
        code: "custom",
        path: ["toPartyId"],
        message: "From and to must be different parties.",
      });
    }

    if (
      new Set(correspondence.referencedCorrespondenceIds).size !==
      correspondence.referencedCorrespondenceIds.length
    ) {
      context.addIssue({
        code: "custom",
        path: ["referencedCorrespondenceIds"],
        message: "Each referenced letter can only be selected once.",
      });
    }
  });

export type CorrespondenceInput = z.input<typeof correspondenceSchema>;
export type Correspondence = z.output<typeof correspondenceSchema>;
