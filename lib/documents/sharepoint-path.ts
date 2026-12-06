export const SHAREPOINT_CLAIMS_SEGMENT = "Claims";
export const SHAREPOINT_DOCUMENTS_SEGMENT = "documents";

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;
const PATH_SEPARATORS = /[\\/]/;

export class SharePointPathError extends Error {
  constructor(segment: string) {
    super(`Invalid SharePoint path segment for ${segment}.`);
    this.name = "SharePointPathError";
  }
}

/**
 * Validates one raw path segment. Values are never rewritten here: callers
 * must supply already server-owned values, and an unsafe value is rejected so
 * a request can never redirect an upload outside the fixed hierarchy.
 */
function validateSegment(value: string, label: string): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > 255 ||
    value.trim() !== value ||
    value.trim().length === 0 ||
    value === "." ||
    value === ".." ||
    value.endsWith(".") ||
    PATH_SEPARATORS.test(value) ||
    CONTROL_CHARACTERS.test(value)
  ) {
    throw new SharePointPathError(label);
  }
  return value;
}

export type SharePointStoragePathInput = {
  /** Validated Entity.code supplied by the server. */
  entityCode: string;
  /** Validated Project.code supplied by the server. */
  projectCode: string;
  /** Validated Matter.id supplied by the server. */
  matterId: string;
  /** Validated, server-generated file name. */
  fileName: string;
};

/**
 * The one supported document hierarchy:
 *   <Entity.code>/<Project.code>/Claims/<Matter.id>/documents/<file>
 */
export function buildSharePointStoragePath(
  input: SharePointStoragePathInput,
): string {
  const entityCode = validateSegment(input.entityCode, "entityCode");
  const projectCode = validateSegment(input.projectCode, "projectCode");
  const matterId = validateSegment(input.matterId, "matterId");
  const fileName = validateSegment(input.fileName, "fileName");

  return [
    entityCode,
    projectCode,
    SHAREPOINT_CLAIMS_SEGMENT,
    matterId,
    SHAREPOINT_DOCUMENTS_SEGMENT,
    fileName,
  ].join("/");
}

/**
 * Validates an internal storage path (for example a disposable smoke folder)
 * without imposing the full document hierarchy.
 */
export function assertSafeSharePointPath(storagePath: string): string[] {
  if (
    typeof storagePath !== "string" ||
    storagePath.length === 0 ||
    storagePath.startsWith("/") ||
    storagePath.endsWith("/")
  ) {
    throw new SharePointPathError("storagePath");
  }

  const segments = storagePath.split("/");
  for (const segment of segments) {
    validateSegment(segment, "storagePath");
  }
  return segments;
}

/**
 * Enforces the exact document hierarchy at the store boundary, so a future
 * caller cannot write to another safe-but-wrong location inside the drive.
 */
export function assertSharePointDocumentPath(storagePath: string): void {
  const segments = assertSafeSharePointPath(storagePath);
  if (
    segments.length !== 6 ||
    segments[2] !== SHAREPOINT_CLAIMS_SEGMENT ||
    segments[4] !== SHAREPOINT_DOCUMENTS_SEGMENT
  ) {
    throw new SharePointPathError("documentPath");
  }
}

/** Encodes every raw Graph path segment exactly once. */
export function encodeGraphPath(storagePath: string): string {
  return assertSafeSharePointPath(storagePath)
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}
