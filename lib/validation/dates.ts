import type { FutureDatePolicy } from "@/lib/uploads/policy";

export const DEFAULT_APP_TIMEZONE = "Asia/Kolkata";

export type FutureDateState = "ok" | "warn" | "block";
export type FutureDateEvaluation = { state: FutureDateState };

function resolveTimeZone(timeZone?: string): string {
  const candidate =
    timeZone?.trim() ||
    /*turbopackIgnore: true*/ process.env.APP_TIMEZONE?.trim() ||
    DEFAULT_APP_TIMEZONE;

  // Validate eagerly so a bad APP_TIMEZONE fails loudly instead of silently
  // falling back to the server's local zone.
  new Intl.DateTimeFormat("en-US", { timeZone: candidate }).format(new Date(0));
  return candidate;
}

/**
 * Returns the calendar date in the business timezone, not the server's local
 * or UTC date. The result is always YYYY-MM-DD.
 */
export function currentBusinessDate(now: Date, timeZone?: string): string {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: resolveTimeZone(timeZone),
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const parts = formatter.formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((value) => value.type === type)?.value ?? "";

  return `${part("year")}-${part("month")}-${part("day")}`;
}

/**
 * Applies the future-date policy to a document date. Only the letter's own
 * date is passed here; a matter due date is a scheduling field and must never
 * be routed through this evaluator.
 */
export function evaluateFutureDate(
  value: string,
  today: string,
  policy: FutureDatePolicy,
): FutureDateEvaluation {
  if (value <= today) return { state: "ok" };
  return { state: policy };
}
