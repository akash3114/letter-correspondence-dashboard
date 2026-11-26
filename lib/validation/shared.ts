import { z } from "zod";
import { convertCroreToRupees } from "../money";

function blankToUndefined(value: unknown): unknown {
  return typeof value === "string" && value.trim() === "" ? undefined : value;
}

export const requiredIdSchema = z
  .string()
  .trim()
  .min(1, "Select an option.")
  .max(128, "The selected value is too long.");

export const optionalIdSchema = z.preprocess(
  blankToUndefined,
  requiredIdSchema.optional(),
);

export function requiredTextSchema(maxLength: number) {
  return z
    .string()
    .trim()
    .min(1, "This field is required.")
    .max(maxLength, `Use ${maxLength} characters or fewer.`);
}

export function optionalTextSchema(maxLength: number) {
  return z.preprocess(
    blankToUndefined,
    z
      .string()
      .trim()
      .max(maxLength, `Use ${maxLength} characters or fewer.`)
      .optional(),
  );
}

export const requiredDateSchema = z
  .string()
  .trim()
  .refine(isISOCalendarDate, "Enter a valid date in YYYY-MM-DD format.");

export const optionalDateSchema = z.preprocess(
  blankToUndefined,
  requiredDateSchema.optional(),
);

export const requiredRupeesSchema = z
  .string()
  .trim()
  .regex(/^\d+$/, "Enter a non-negative whole-rupee amount.")
  .transform((value) => BigInt(value));

export const optionalRupeesSchema = z.preprocess(
  blankToUndefined,
  requiredRupeesSchema.optional(),
);

export const requiredCroreSchema = z
  .string()
  .trim()
  .regex(
    /^\d+(?:\.\d{1,7})?$/,
    "Enter a non-negative amount in crore with up to 7 decimal places.",
  )
  .transform((value) => convertCroreToRupees(value));

export const optionalCroreSchema = z.preprocess(
  blankToUndefined,
  requiredCroreSchema.optional(),
);

export function toUtcDate(isoDate: string): Date {
  return new Date(`${isoDate}T00:00:00.000Z`);
}

function isISOCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const date = new Date(`${value}T00:00:00.000Z`);

  return (
    !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}
