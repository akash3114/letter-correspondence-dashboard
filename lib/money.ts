export const RUPEES_PER_CRORE = BigInt(10_000_000);

const integerFormatter = new Intl.NumberFormat("en-IN", {
  maximumFractionDigits: 0,
});

export function formatRupeesAsCrore(
  amount: bigint | null | undefined,
  fractionDigits = 2,
): string {
  if (amount === null || amount === undefined) {
    return "—";
  }

  if (
    !Number.isInteger(fractionDigits) ||
    fractionDigits < 0 ||
    fractionDigits > 7
  ) {
    throw new RangeError("fractionDigits must be an integer between 0 and 7.");
  }

  const isNegative = amount < BigInt(0);
  const absoluteAmount = isNegative ? -amount : amount;
  const scale = BigInt(10) ** BigInt(fractionDigits);
  const roundedUnits =
    (absoluteAmount * scale + RUPEES_PER_CRORE / BigInt(2)) / RUPEES_PER_CRORE;
  const wholeCrore = roundedUnits / scale;
  const fraction = (roundedUnits % scale)
    .toString()
    .padStart(fractionDigits, "0");
  const formattedAmount = `${isNegative ? "-" : ""}₹${integerFormatter.format(wholeCrore)}${
    fractionDigits === 0 ? "" : `.${fraction}`
  }`;

  return `${formattedAmount} crore`;
}

/**
 * Approved minus received, clamped at zero. BigInt keeps large claim amounts
 * exact, and a negative difference is shown as zero rather than a credit.
 */
export function nonNegativeBalance(
  approved: bigint | string | number,
  received: bigint | string | number,
): bigint {
  const difference = BigInt(approved) - BigInt(received);
  return difference > 0n ? difference : 0n;
}

/** Exact rupee → crore decimal string, without trailing zeros (for form values). */
export function formatRupeesAsCroreInput(amount: bigint): string {
  const sign = amount < BigInt(0) ? "-" : "";
  const absolute = amount < BigInt(0) ? -amount : amount;
  const whole = absolute / RUPEES_PER_CRORE;
  const fraction = (absolute % RUPEES_PER_CRORE)
    .toString()
    .padStart(7, "0")
    .replace(/0+$/, "");

  return `${sign}${whole}${fraction ? `.${fraction}` : ""}`;
}

export function convertCroreToRupees(value: string): bigint {
  const match = /^([+-]?)(\d+)(?:\.(\d{1,7}))?$/.exec(value.trim());

  if (!match) {
    throw new RangeError(
      "Enter a crore amount with up to 7 decimal places (one rupee).",
    );
  }

  const [, sign, wholePart, fractionPart = ""] = match;
  const fractionInRupees = BigInt(fractionPart.padEnd(7, "0") || "0");
  const amount = BigInt(wholePart) * RUPEES_PER_CRORE + fractionInRupees;

  return sign === "-" ? -amount : amount;
}
