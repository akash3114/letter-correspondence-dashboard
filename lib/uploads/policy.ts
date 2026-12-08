import type { SystemSettings } from "@/lib/settings";
import {
  DEFAULT_ALLOWED_FILE_EXTENSIONS,
  MAX_FILES_PER_LETTER,
  normalizeFileExtensions,
} from "@/lib/validation/files";

export {
  DEFAULT_ALLOWED_FILE_EXTENSIONS,
  MAX_FILES_PER_LETTER,
  normalizeFileExtensions as normalizeAllowedExtensions,
};

export type FutureDatePolicy = "warn" | "block";

export type UploadPolicy = {
  maxFileSizeBytes: number;
  maxFilesPerLetter: number;
  maxTotalBytes: number;
  allowedExtensions: string[];
  futureDatePolicy: FutureDatePolicy;
};

export function createUploadPolicy(
  settings: Pick<
    SystemSettings,
    "maxFileSizeBytes" | "allowedFileExtensions" | "futureDatePolicy"
  >,
): UploadPolicy {
  return {
    maxFileSizeBytes: settings.maxFileSizeBytes,
    maxFilesPerLetter: MAX_FILES_PER_LETTER,
    maxTotalBytes: settings.maxFileSizeBytes * MAX_FILES_PER_LETTER,
    allowedExtensions: normalizeFileExtensions(settings.allowedFileExtensions),
    futureDatePolicy: settings.futureDatePolicy,
  };
}

/**
 * Reads the runtime upload policy from the editable system settings. The
 * settings table is the source of truth, so a changed ceiling or allowlist
 * takes effect on the next upload without a restart.
 */
export async function getUploadPolicy(): Promise<UploadPolicy> {
  const { getSystemSettings } = await import("@/lib/settings");
  return createUploadPolicy(await getSystemSettings());
}
