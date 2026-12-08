import { Buffer } from "node:buffer";

export const MAX_FILES_PER_LETTER = 10;

/** Legacy form-hint/test defaults; runtime enforcement uses UploadPolicy. */
export const MAX_FILE_BYTES = 20 * 1024 * 1024;
/** @deprecated Runtime totals now come from UploadPolicy.maxTotalBytes. */
export const MAX_TOTAL_UPLOAD_BYTES = 25 * 1024 * 1024;

/** Broad default allowlist, stored without the leading dot like the seed does. */
export const DEFAULT_ALLOWED_FILE_EXTENSIONS = [
  "pdf",
  "doc",
  "docx",
  "xls",
  "xlsx",
  "jpg",
  "jpeg",
  "png",
  "msg",
  "eml",
] as const;

/** Dotted form used by the file input, MIME checks and legacy callers. */
export const ALLOWED_FILE_EXTENSIONS: readonly string[] =
  DEFAULT_ALLOWED_FILE_EXTENSIONS.map((extension) => `.${extension}`);

export type UploadCandidate = { name: string; size: number };

/** The subset of UploadPolicy needed to validate a submitted file list. */
export type UploadFilePolicy = {
  maxFileSizeBytes: number;
  maxFilesPerLetter: number;
  maxTotalBytes: number;
  allowedExtensions: readonly string[];
};

export function getFileExtension(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  return dot === -1 ? "" : fileName.slice(dot).toLowerCase();
}

/**
 * Lowercases extensions, adds a leading dot when missing, and removes
 * duplicates while preserving the configured order.
 */
export function normalizeFileExtensions(
  extensions: readonly string[],
): string[] {
  const normalized: string[] = [];
  for (const extension of extensions) {
    const trimmed = extension.trim().toLowerCase();
    if (!trimmed) continue;
    const dotted = trimmed.startsWith(".") ? trimmed : `.${trimmed}`;
    if (!normalized.includes(dotted)) normalized.push(dotted);
  }
  return normalized;
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    const megabytes = bytes / (1024 * 1024);
    return `${Number.isInteger(megabytes) ? megabytes : megabytes.toFixed(2)} MB`;
  }
  if (bytes >= 1024) {
    const kilobytes = bytes / 1024;
    return `${Number.isInteger(kilobytes) ? kilobytes : kilobytes.toFixed(2)} KB`;
  }
  return `${bytes} bytes`;
}

/** Returns an error message, or undefined when the file list is acceptable. */
export function validateUploadFiles(
  files: readonly UploadCandidate[],
  policy: UploadFilePolicy,
): string | undefined {
  const realFiles = files.filter((file) => file.name !== "" || file.size > 0);

  if (realFiles.length === 0) {
    return "Attach at least one file (the scanned letter).";
  }

  if (realFiles.length > policy.maxFilesPerLetter) {
    return `Attach at most ${policy.maxFilesPerLetter} files per letter.`;
  }

  const allowedExtensions = normalizeFileExtensions(policy.allowedExtensions);
  let total = 0;
  for (const file of realFiles) {
    const extension = getFileExtension(file.name);
    if (!allowedExtensions.includes(extension)) {
      return `"${file.name}" is not an allowed file type. Allowed: ${allowedExtensions.join(", ")}.`;
    }
    if (file.size === 0) {
      return `"${file.name}" is empty.`;
    }
    if (file.size > policy.maxFileSizeBytes) {
      return `"${file.name}" is larger than ${formatBytes(policy.maxFileSizeBytes)}.`;
    }
    total += file.size;
  }

  if (total > policy.maxTotalBytes) {
    return `Files together must be ${formatBytes(policy.maxTotalBytes)} or smaller.`;
  }

  return undefined;
}

/** Canonical MIME types for the allowed extensions (PLAN.md §11). */
export const MIME_BY_EXTENSION: Record<string, string> = {
  ".pdf": "application/pdf",
  ".doc": "application/msword",
  ".docx":
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".msg": "application/vnd.ms-outlook",
  ".eml": "message/rfc822",
};

const ZIP_SIGNATURES = [
  [0x50, 0x4b, 0x03, 0x04], // local file header
  [0x50, 0x4b, 0x05, 0x06], // empty archive
  [0x50, 0x4b, 0x07, 0x08], // spanned archive
] as const;

const OLE2_SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

const EML_HEADER =
  /^(From|Return-Path|Received|Date|Subject|Message-ID|MIME-Version):/im;

function startsWith(bytes: Uint8Array, prefix: readonly number[]): boolean {
  return (
    bytes.length >= prefix.length &&
    prefix.every((byte, index) => bytes[index] === byte)
  );
}

function containsAscii(bytes: Uint8Array, needle: string): boolean {
  return Buffer.from(bytes).includes(Buffer.from(needle, "latin1"));
}

/**
 * Validates that the file contents match its extension. `head` should be the
 * first ~64 KiB of the staged file and `tail` the last ~256 KiB (ZIP entry
 * names can appear in the central directory at the end of an archive).
 * Returns the canonical MIME type, or throws with a user-facing explanation.
 */
export function detectMimeType(
  fileName: string,
  head: Uint8Array,
  tail: Uint8Array,
  allowedExtensions: readonly string[],
): string {
  const extension = getFileExtension(fileName);
  const allowed = normalizeFileExtensions(allowedExtensions);
  if (!allowed.includes(extension)) {
    throw new Error(
      `"${fileName}" is not an allowed file type. Allowed: ${allowed.join(", ")}.`,
    );
  }

  const mimeType = MIME_BY_EXTENSION[extension];
  if (!mimeType) {
    throw new Error(`"${fileName}" does not have a supported content check.`);
  }

  const contents = Buffer.concat([Buffer.from(head), Buffer.from(tail)]);
  const isZip = ZIP_SIGNATURES.some((signature) => startsWith(head, signature));
  const isOle2 = startsWith(head, OLE2_SIGNATURE);
  const isJpeg = startsWith(head, [0xff, 0xd8, 0xff]);
  const isPng = startsWith(head, [0x89, 0x50, 0x4e, 0x47]);

  let matches = false;
  switch (extension) {
    case ".pdf":
      matches = startsWith(head, [0x25, 0x50, 0x44, 0x46, 0x2d]); // %PDF-
      break;
    case ".docx":
      matches = isZip && containsAscii(contents, "word/document.xml");
      break;
    case ".xlsx":
      matches = isZip && containsAscii(contents, "xl/workbook.xml");
      break;
    case ".jpg":
    case ".jpeg":
      matches = isJpeg;
      break;
    case ".png":
      matches = isPng;
      break;
    case ".doc":
    case ".xls":
    case ".msg":
      // Legacy Office/Outlook formats are opaque; accept only the OLE2 header.
      matches = isOle2;
      break;
    case ".eml":
      // No magic bytes: require RFC 5322-style headers and no binary content.
      matches =
        !head.includes(0) &&
        EML_HEADER.test(Buffer.from(head.subarray(0, 4096)).toString("utf8"));
      break;
  }

  if (!matches) {
    throw new Error(
      `"${fileName}" does not match its contents. The file must really be a ${extension.toUpperCase().slice(1)} document.`,
    );
  }

  return mimeType;
}
