import { Buffer } from "node:buffer";

export const MAX_FILES_PER_LETTER = 10;
export const MAX_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_TOTAL_UPLOAD_BYTES = 25 * 1024 * 1024;
export const ALLOWED_FILE_EXTENSIONS = [
  ".pdf",
  ".doc",
  ".docx",
  ".xls",
  ".xlsx",
  ".jpg",
  ".jpeg",
  ".png",
  ".msg",
  ".eml",
] as const;

export type UploadCandidate = { name: string; size: number };

export function getFileExtension(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  return dot === -1 ? "" : fileName.slice(dot).toLowerCase();
}

/** Returns an error message, or undefined when the file list is acceptable. */
export function validateUploadFiles(
  files: readonly UploadCandidate[],
): string | undefined {
  const realFiles = files.filter((file) => file.name !== "" || file.size > 0);

  if (realFiles.length === 0) {
    return "Attach at least one file (the scanned letter).";
  }

  if (realFiles.length > MAX_FILES_PER_LETTER) {
    return `Attach at most ${MAX_FILES_PER_LETTER} files per letter.`;
  }

  let total = 0;
  for (const file of realFiles) {
    const extension = getFileExtension(file.name);
    if (!(ALLOWED_FILE_EXTENSIONS as readonly string[]).includes(extension)) {
      return `"${file.name}" is not an allowed file type. Allowed: ${ALLOWED_FILE_EXTENSIONS.join(", ")}.`;
    }
    if (file.size === 0) {
      return `"${file.name}" is empty.`;
    }
    if (file.size > MAX_FILE_BYTES) {
      return `"${file.name}" is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB.`;
    }
    total += file.size;
  }

  if (total > MAX_TOTAL_UPLOAD_BYTES) {
    return `Files together must be under ${MAX_TOTAL_UPLOAD_BYTES / 1024 / 1024} MB.`;
  }

  return undefined;
}

/** Canonical MIME types for the allowed extensions (PLAN.md §11). */
export const MIME_BY_EXTENSION: Record<
  (typeof ALLOWED_FILE_EXTENSIONS)[number],
  string
> = {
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
): string {
  const extension = getFileExtension(fileName);
  if (!(ALLOWED_FILE_EXTENSIONS as readonly string[]).includes(extension)) {
    throw new Error(
      `"${fileName}" is not an allowed file type. Allowed: ${ALLOWED_FILE_EXTENSIONS.join(", ")}.`,
    );
  }

  const mimeType =
    MIME_BY_EXTENSION[extension as keyof typeof MIME_BY_EXTENSION];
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
