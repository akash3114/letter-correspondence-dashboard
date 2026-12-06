import { deflateRawSync } from "node:zlib";
import type { ExportNotice } from "@/lib/export/limits";

export type ExportColumn = { header: string; key: string };

/** Compatibility alias for callers using the earlier export type name. */
export type XlsxColumn = ExportColumn;

const XML_DECLARATION =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const SPREADSHEET_NS =
  "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const RELATIONSHIP_NS =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Escapes text for inclusion in an OOXML inline string. */
export function escapeXml(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** Compatibility alias for the earlier helper name. */
export const xmlEscape = escapeXml;

/** Never emit a raw bigint (or any non-string value) into a spreadsheet cell. */
function cellText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

export function columnName(index: number): string {
  let value = index + 1;
  let name = "";
  while (value > 0) {
    const remainder = (value - 1) % 26;
    name = String.fromCharCode(65 + remainder) + name;
    value = Math.floor((value - 1) / 26);
  }
  return name;
}

function worksheetXml(
  rows: Array<Record<string, string>>,
  columns: Array<{ header: string; key: string }>,
): string {
  const header = columns
    .map(
      (column, index) =>
        `<c r="${columnName(index)}1" t="inlineStr"><is><t xml:space="preserve">${escapeXml(
          column.header,
        )}</t></is></c>`,
    )
    .join("");
  const body = rows
    .map((row, rowIndex) => {
      const rowNumber = rowIndex + 2;
      const cells = columns
        .map(
          (column, columnIndex) =>
            `<c r="${columnName(columnIndex)}${rowNumber}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(
              cellText(row[column.key]),
            )}</t></is></c>`,
        )
        .join("");
      return `<row r="${rowNumber}">${cells}</row>`;
    })
    .join("");
  const lastColumn = columnName(Math.max(columns.length - 1, 0));
  return `${XML_DECLARATION}<worksheet xmlns="${SPREADSHEET_NS}"><dimension ref="A1:${lastColumn}${rows.length + 1}"/><sheetViews><sheetView workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/><sheetData><row r="1">${header}</row>${body}</sheetData></worksheet>`;
}

function contentTypesXml(sheetCount: number): string {
  const sheets = Array.from(
    { length: sheetCount },
    (_, index) =>
      `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
  ).join("");
  return `${XML_DECLARATION}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets}<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`;
}

const ROOT_RELS_XML = `${XML_DECLARATION}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${RELATIONSHIP_NS}/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="${RELATIONSHIP_NS}/extended-properties" Target="docProps/app.xml"/></Relationships>`;

function sheetName(value: string): string {
  const cleaned = value
    .replace(/[:\\/?*[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 31);
  return cleaned || "Sheet1";
}

/** Excel sheet names are case-insensitive and capped at 31 characters. */
function uniqueSheetName(value: string, used: Set<string>, index: number) {
  const base = sheetName(value || `Sheet${index + 1}`);
  let candidate = base;
  let suffix = 2;
  while (used.has(candidate.toLowerCase())) {
    const tag = ` (${suffix})`;
    candidate = `${base.slice(0, 31 - tag.length).trimEnd()}${tag}`;
    suffix += 1;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

function workbookXml(names: string[]): string {
  const sheets = names
    .map(
      (name, index) =>
        `<sheet name="${escapeXml(name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`,
    )
    .join("");
  return `${XML_DECLARATION}<workbook xmlns="${SPREADSHEET_NS}" xmlns:r="${RELATIONSHIP_NS}"><sheets>${sheets}</sheets></workbook>`;
}

function workbookRelsXml(sheetCount: number): string {
  const relationships = Array.from(
    { length: sheetCount },
    (_, index) =>
      `<Relationship Id="rId${index + 1}" Type="${RELATIONSHIP_NS}/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`,
  ).join("");
  return `${XML_DECLARATION}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relationships}</Relationships>`;
}

const APP_XML = `${XML_DECLARATION}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Letter Correspondence Dashboard</Application></Properties>`;

type ZipEntry = { name: string; data: Buffer };

/** Minimal ZIP (deflate) container writer built on node:zlib. */
function writeZip(entries: ZipEntry[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf8");
    const compressed = deflateRawSync(entry.data, { level: 6 });
    const checksum = crc32(entry.data);

    const local = Buffer.alloc(30 + name.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x0021, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    name.copy(local, 30);

    const central = Buffer.alloc(46 + name.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x0021, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    name.copy(central, 46);

    localParts.push(local, compressed);
    centralParts.push(central);
    offset += local.length + compressed.length;
  }

  const centralSize = centralParts.reduce(
    (total, part) => total + part.length,
    0,
  );
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, ...centralParts, end]);
}

export type XlsxSheet = {
  name: string;
  rows: Array<Record<string, string>>;
  columns: Array<{ header: string; key: string }>;
};

/**
 * Builds a valid multi-sheet .xlsx package using only Node.js built-ins. Cells
 * are inline strings so no sharedStrings part is required.
 */
export function buildXlsxWorkbook(sheets: readonly XlsxSheet[]): Uint8Array {
  if (sheets.length === 0) {
    throw new RangeError("At least one worksheet is required.");
  }

  const used = new Set<string>();
  const names = sheets.map((sheet, index) =>
    uniqueSheetName(sheet.name, used, index),
  );
  const entries: ZipEntry[] = [
    {
      name: "[Content_Types].xml",
      data: Buffer.from(contentTypesXml(sheets.length), "utf8"),
    },
    { name: "_rels/.rels", data: Buffer.from(ROOT_RELS_XML, "utf8") },
    {
      name: "xl/workbook.xml",
      data: Buffer.from(workbookXml(names), "utf8"),
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      data: Buffer.from(workbookRelsXml(sheets.length), "utf8"),
    },
    ...sheets.map((sheet, index) => ({
      name: `xl/worksheets/sheet${index + 1}.xml`,
      data: Buffer.from(worksheetXml(sheet.rows, sheet.columns), "utf8"),
    })),
    { name: "docProps/app.xml", data: Buffer.from(APP_XML, "utf8") },
  ];

  return new Uint8Array(writeZip(entries));
}

/** A6-style worksheet that makes a truncated export impossible to miss. */
function exportNoticeSheet(notice: ExportNotice): XlsxSheet {
  const truncated = notice.truncated || notice.exportedRows < notice.totalRows;
  return {
    name: "Export notice",
    columns: [
      { header: "Export notice", key: "field" },
      { header: "Value", key: "value" },
    ],
    rows: [
      { field: "Status", value: "EXPORT TRUNCATED" },
      { field: "Truncated", value: truncated ? "Yes" : "No" },
      { field: "Exported rows", value: String(notice.exportedRows) },
      { field: "Total matching rows", value: String(notice.totalRows) },
      { field: "Row cap", value: String(notice.rowCap) },
      { field: "Filters", value: notice.filters || "None" },
    ],
  };
}

/**
 * Register export workbook. The first sheet stays the data sheet; a truncated
 * export appends a second "Export notice" sheet with the exact counts and
 * filters, so no consumer can mistake a partial file for a complete one.
 */
export function buildRegisterXlsx(
  rows: Array<Record<string, string>>,
  columns: Array<{ header: string; key: string }>,
  options: { sheetName?: string; notice?: ExportNotice } = {},
): Uint8Array {
  const sheets: XlsxSheet[] = [
    { name: options.sheetName ?? "Register", rows, columns },
  ];
  if (
    options.notice &&
    (options.notice.truncated ||
      options.notice.exportedRows < options.notice.totalRows)
  ) {
    sheets.push(exportNoticeSheet(options.notice));
  }
  return buildXlsxWorkbook(sheets);
}
