export type ExportColumn = { header: string; key: string };

/** Compatibility alias for callers using the earlier export type name. */
export type XlsxColumn = ExportColumn;

const UTF8_BOM = "\uFEFF";

/** Prefix a leading formula character so spreadsheet apps treat it as text. */
export function neutralizeFormula(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

function cellText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) return value.toISOString();
  return neutralizeFormula(String(value));
}

/** RFC 4180 cell quoting, including formula-injection neutralization. */
export function escapeCsvCell(value: string): string {
  const safe = neutralizeFormula(value ?? "");
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** RFC 4180 CSV with a UTF-8 BOM for Excel compatibility. */
export function buildRegisterCsv(
  rows: Array<Record<string, string>>,
  columns: Array<{ header: string; key: string }>,
): string {
  const lines = [
    columns.map((column) => escapeCsvCell(cellText(column.header))).join(","),
    ...rows.map((row) =>
      columns
        .map((column) => escapeCsvCell(cellText(row[column.key])))
        .join(","),
    ),
  ];

  return `${UTF8_BOM}${lines.join("\r\n")}\r\n`;
}
