const dateFormatter = new Intl.DateTimeFormat("en-IN", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/** Formats a date-only value (stored as UTC midnight) without shifting the day. */
export function formatDate(value: Date | null | undefined): string {
  return value ? dateFormatter.format(value) : "—";
}

export function formatFileSize(bytes: bigint | number): string {
  const size = Number(bytes);
  if (size < 1024) {
    return `${size} B`;
  }
  if (size < 1024 * 1024) {
    return `${(size / 1024).toFixed(0)} KB`;
  }
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}
