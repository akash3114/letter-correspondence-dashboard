export type FinancialYearInput = {
  /** Latest correspondence letter date, when the matter has one. */
  latestLetterDate?: Date | string | number | null;
  createdAt: Date | string | number;
};

/** Indian financial year (April–March), e.g. 2027-01-31 -> "FY2026-27". */
export function financialYearForDate(date: Date | string | number): string {
  const value = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(value.getTime())) {
    throw new RangeError(
      "A valid date is required for financial year bucketing.",
    );
  }
  const startYear =
    value.getUTCMonth() >= 3
      ? value.getUTCFullYear()
      : value.getUTCFullYear() - 1;
  return `FY${startYear}-${String(startYear + 1).slice(-2)}`;
}

/** Inclusive UTC date bounds for an "FY2026-27" style label. */
export function financialYearDateRange(label: string): {
  from: string;
  to: string;
} {
  const match = /^FY(\d{4})-(\d{2})$/.exec(label);
  if (!match) throw new RangeError("Invalid financial year label.");
  const startYear = Number(match[1]);
  const endYear = 2000 + Number(match[2]);
  if (endYear !== startYear + 1) {
    throw new RangeError("Invalid financial year label.");
  }
  return {
    from: new Date(Date.UTC(startYear, 3, 1)).toISOString().slice(0, 10),
    to: new Date(Date.UTC(endYear, 2, 31)).toISOString().slice(0, 10),
  };
}

/**
 * A matter belongs to the financial year of its latest correspondence letter,
 * falling back to the matter's creation date when no letter exists.
 */
export function financialYearForMatter({
  latestLetterDate,
  createdAt,
}: FinancialYearInput): string {
  return financialYearForDate(latestLetterDate ?? createdAt);
}
