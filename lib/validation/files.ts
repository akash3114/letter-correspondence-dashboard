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
