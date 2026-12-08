import "server-only";

import { Buffer } from "node:buffer";
import { rm } from "node:fs/promises";
import path from "node:path";
import { isInside } from "@/lib/documents/local-store";
import {
  getStagingRoot,
  stageUploadPart,
  type StagedUpload,
} from "@/lib/uploads/staging";
import { parseMultipartStream } from "@/lib/uploads/multipart";
import type { UploadPolicy } from "@/lib/uploads/policy";
import {
  correspondenceSchema,
  type Correspondence,
} from "@/lib/validation/correspondence";
import {
  currentBusinessDate,
  evaluateFutureDate,
} from "@/lib/validation/dates";
import { matterCreateSchema, type MatterCreate } from "@/lib/validation/matter";

/** Mirrors the create form's limit; a single request may hold this many letters. */
export const MAX_LETTERS_PER_CREATE = 10;

/** Bounds a single text field, part header block, and the whole field payload. */
export const MAX_UPLOAD_FIELD_BYTES = 64 * 1024;
export const MAX_UPLOAD_HEADER_BYTES = 16 * 1024;
const MAX_UPLOAD_FIELD_TOTAL_BYTES = 1024 * 1024;
const MAX_UPLOAD_PARTS = 512;

const LETTER_FIELDS = {
  direction: "direction",
  letterTypeId: "letterTypeId",
  referenceNo: "referenceNo",
  letterDate: "letterDate",
  receivedSentDate: "receivedSentDate",
  fromPartyId: "fromPartyId",
  toPartyId: "toPartyId",
  letterSubject: "subject",
  summary: "summary",
  letterRemarks: "remarks",
  statedAmountCrore: "statedAmountCrore",
} as const;

const LETTER_FIELD_BY_SCHEMA_KEY: Record<string, string> = Object.fromEntries(
  Object.entries(LETTER_FIELDS).map(([field, key]) => [key, field]),
);

const MATTER_FIELDS = [
  "projectId",
  "claimTypeId",
  "subject",
  "description",
  "remarks",
  "priority",
  "raisedById",
  "raisedAgainstId",
  "ownerUserId",
  "hoHandlerUserId",
  "dueDate",
  "claimedAmountCrore",
  "approvedAmountCrore",
  "receivedAmountCrore",
  "initialClaimedAmountCrore",
] as const;

const CLAIM_FIELD = /^letters\.(\d+)\.([A-Za-z][A-Za-z0-9]*)$/;
const CLAIM_FILE = /^files\.(\d+)$/;

const FUTURE_DATE_MESSAGE: Record<"letterDate" | "receivedSentDate", string> = {
  letterDate: "The document date cannot be in the future.",
  receivedSentDate: "The received/sent date cannot be in the future.",
};

const SIZE_ERROR =
  /(?:is|are) larger than|total limit|Uploads must be under|Attach at most \d+ files|Files together are larger than|Part headers are larger than|Form field .* larger than/i;
const VALIDATION_ERROR =
  /Malformed multipart|Expected a multipart\/form-data|multipart request|not an allowed file type|is empty\.|does not match its contents|does not have a supported content check|Choose between|Unexpected form field|Duplicate form field|Only letters from this matter/i;

export type FutureDateWarning = {
  field: string;
  value: string;
};

export type ParsedUploadLetter = {
  letter: Correspondence;
  files: StagedUpload[];
  futureDateWarnings: FutureDateWarning[];
};

export type ParsedClaimUpload = {
  matter: MatterCreate;
  letters: ParsedUploadLetter[];
  values: Record<string, string | string[]>;
};

export type ParsedLetterUpload = ParsedUploadLetter;

export type UploadParseFailure = {
  ok: false;
  status: 400 | 413;
  message: string;
  fieldErrors?: Record<string, string>;
  values?: Record<string, string | string[]>;
};

export type UploadParseResult<T> = { ok: true; value: T } | UploadParseFailure;

type UploadKind = "claim" | "letter";

type RawUpload = {
  fields: Map<string, string[]>;
  files: Map<number, StagedUpload[]>;
};

class UploadRequestError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 413 = 400,
  ) {
    super(message);
    this.name = "UploadRequestError";
  }
}

function firstField(raw: RawUpload, name: string): string {
  return raw.fields.get(name)?.[0] ?? "";
}

function flattenFields(raw: RawUpload): Record<string, string | string[]> {
  const values: Record<string, string | string[]> = {};
  for (const [name, entries] of raw.fields) {
    values[name] = name.endsWith("referencedCorrespondenceIds")
      ? [...entries]
      : (entries[0] ?? "");
  }
  return values;
}

function allStaged(raw: RawUpload): StagedUpload[] {
  return [...raw.files.values()].flat();
}

function parseLetterCount(raw: RawUpload): number {
  const value = firstField(raw, "letterCount").trim();
  if (!value) return 1;

  const count = Number(value);
  if (!Number.isInteger(count) || count < 1 || count > MAX_LETTERS_PER_CREATE) {
    throw new UploadRequestError(
      `Choose between 1 and ${MAX_LETTERS_PER_CREATE} documents.`,
    );
  }
  return count;
}

function claimFieldAllowed(name: string): boolean {
  if ((MATTER_FIELDS as readonly string[]).includes(name)) return true;
  if (name === "letterCount") return true;
  const match = CLAIM_FIELD.exec(name);
  if (!match) return false;
  const index = Number(match[1]);
  return (
    Number.isInteger(index) &&
    index >= 0 &&
    index < MAX_LETTERS_PER_CREATE &&
    Object.hasOwn(LETTER_FIELDS, match[2])
  );
}

function claimFileIndex(name: string): number | undefined {
  const match = CLAIM_FILE.exec(name);
  if (!match) return undefined;
  const index = Number(match[1]);
  return Number.isInteger(index) && index >= 0 && index < MAX_LETTERS_PER_CREATE
    ? index
    : undefined;
}

function letterFieldAllowed(name: string): boolean {
  return (
    Object.hasOwn(LETTER_FIELDS, name) || name === "referencedCorrespondenceIds"
  );
}

function letterFileIndex(name: string): number | undefined {
  return name === "files" ? 0 : undefined;
}

function fieldAllowed(kind: UploadKind, name: string): boolean {
  return kind === "claim" ? claimFieldAllowed(name) : letterFieldAllowed(name);
}

function fileIndexFor(kind: UploadKind, name: string): number | undefined {
  return kind === "claim" ? claimFileIndex(name) : letterFileIndex(name);
}

/**
 * Pulls the multipart stream and stages each file as it arrives. Nothing is
 * buffered by Content-Length, File.size, or a whole-request read; the parser
 * and staging layer enforce the byte, count, field and header budgets while
 * streaming. On any failure every file staged so far is removed.
 */
async function readMultipart(
  request: Request,
  policy: UploadPolicy,
  kind: UploadKind,
): Promise<RawUpload> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("multipart/form-data")) {
    throw new UploadRequestError("Upload the form as multipart/form-data.");
  }
  if (!request.body) {
    throw new UploadRequestError("The upload request has no body.");
  }

  const fields = new Map<string, string[]>();
  const files = new Map<number, StagedUpload[]>();
  const staged: StagedUpload[] = [];
  let parts = 0;
  let fieldBytes = 0;

  try {
    for await (const part of parseMultipartStream(request.body, contentType, {
      maxFileBytes: policy.maxFileSizeBytes,
      // The policy total is one letter's budget (per-file ceiling x 10). Only
      // a create request may hold up to ten letters, so only that route scales
      // the request-wide stream budget; the add-letter route stays at 1x. The
      // per-letter total is rechecked after grouping below.
      maxTotalFileBytes:
        policy.maxTotalBytes * (kind === "claim" ? MAX_LETTERS_PER_CREATE : 1),
      maxFiles:
        policy.maxFilesPerLetter *
        (kind === "claim" ? MAX_LETTERS_PER_CREATE : 1),
      maxFieldBytes: MAX_UPLOAD_FIELD_BYTES,
      maxHeaderBytes: MAX_UPLOAD_HEADER_BYTES,
    })) {
      parts += 1;
      if (parts > MAX_UPLOAD_PARTS) {
        throw new UploadRequestError("Too many parts in the upload.", 413);
      }

      if (part.type === "field") {
        if (!fieldAllowed(kind, part.name)) {
          throw new UploadRequestError(`Unexpected form field "${part.name}".`);
        }

        fieldBytes += Buffer.byteLength(part.value, "utf8");
        if (fieldBytes > MAX_UPLOAD_FIELD_TOTAL_BYTES) {
          throw new UploadRequestError("The form fields are too large.", 413);
        }

        const values = fields.get(part.name) ?? [];
        if (
          values.length > 0 &&
          !part.name.endsWith("referencedCorrespondenceIds")
        ) {
          throw new UploadRequestError(`Duplicate form field "${part.name}".`);
        }
        values.push(part.value);
        fields.set(part.name, values);
        continue;
      }

      const index = fileIndexFor(kind, part.name);
      if (index === undefined) {
        throw new UploadRequestError(`Unexpected file field "${part.name}".`);
      }

      const upload = await stageUploadPart(part, policy);
      staged.push(upload);
      const letterFiles = files.get(index) ?? [];
      letterFiles.push(upload);
      files.set(index, letterFiles);
    }
  } catch (error) {
    await discardStagedUploads(staged);
    throw error;
  }

  return { fields, files };
}

function collectFieldErrors(
  issues: readonly { path: PropertyKey[]; message: string }[],
  prefix = "",
  schemaKeyToField: Record<string, string> = {},
): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const issue of issues) {
    const key = String(issue.path[0] ?? "form");
    const field = schemaKeyToField[key] ?? key;
    errors[`${prefix}${field}`] ??= issue.message;
  }
  return errors;
}

function parseMatter(raw: RawUpload): {
  matter?: MatterCreate;
  values: Record<string, string>;
  errors: Record<string, string>;
} {
  const values: Record<string, string> = {};
  for (const field of MATTER_FIELDS) values[field] = firstField(raw, field);
  values.claimedAmountCrore =
    values.claimedAmountCrore || values.initialClaimedAmountCrore;

  const parsed = matterCreateSchema.safeParse(values);
  if (!parsed.success) {
    return {
      values,
      errors: collectFieldErrors(parsed.error.issues),
    };
  }
  return { matter: parsed.data, values, errors: {} };
}

function parseLetter(
  raw: RawUpload,
  prefix: string,
  policy: UploadPolicy,
  today: string,
): {
  letter?: Correspondence;
  files: StagedUpload[];
  warnings: FutureDateWarning[];
  errors: Record<string, string>;
} {
  const input: Record<string, unknown> = {
    referencedCorrespondenceIds:
      raw.fields.get(`${prefix}referencedCorrespondenceIds`) ?? [],
  };
  for (const [field, schemaKey] of Object.entries(LETTER_FIELDS)) {
    input[schemaKey] = firstField(raw, `${prefix}${field}`);
  }

  const parsed = correspondenceSchema.safeParse(input);
  const index = prefix ? Number(prefix.split(".")[1]) : 0;
  const files = raw.files.get(Number.isInteger(index) ? index : 0) ?? [];

  if (!parsed.success) {
    return {
      files,
      warnings: [],
      errors: collectFieldErrors(
        parsed.error.issues,
        prefix,
        LETTER_FIELD_BY_SCHEMA_KEY,
      ),
    };
  }

  const errors: Record<string, string> = {};
  const warnings: FutureDateWarning[] = [];
  for (const field of ["letterDate", "receivedSentDate"] as const) {
    const value = parsed.data[field];
    const evaluation = evaluateFutureDate(
      value,
      today,
      policy.futureDatePolicy,
    );
    if (evaluation.state === "block") {
      errors[`${prefix}${field}`] = FUTURE_DATE_MESSAGE[field];
    } else if (evaluation.state === "warn") {
      warnings.push({ field: `${prefix}${field}`, value });
    }
  }

  if (files.length === 0) {
    errors[`${prefix}files`] = "Attach at least one file (the scanned letter).";
  }
  if (files.length > policy.maxFilesPerLetter) {
    throw new UploadRequestError(
      `Attach at most ${policy.maxFilesPerLetter} files per letter.`,
      413,
    );
  }

  const totalBytes = files.reduce((total, file) => total + file.sizeBytes, 0);
  if (totalBytes > policy.maxTotalBytes) {
    throw new UploadRequestError(
      `Files for this document must be under ${policy.maxTotalBytes / 1024 / 1024} MB.`,
      413,
    );
  }

  return { letter: parsed.data, files, warnings, errors };
}

export function classifyUploadError(
  error: unknown,
): { status: 400 | 413; message: string } | null {
  if (error instanceof UploadRequestError) {
    return { status: error.status, message: error.message };
  }

  const message = error instanceof Error ? error.message : "";
  if (SIZE_ERROR.test(message)) {
    return { status: 413, message };
  }
  if (VALIDATION_ERROR.test(message)) {
    return { status: 400, message };
  }
  return null;
}

function failureFrom(error: unknown): UploadParseFailure | null {
  const failure = classifyUploadError(error);
  return failure ? { ok: false, ...failure } : null;
}

function invalidFields(
  values: Record<string, string | string[]>,
  fieldErrors: Record<string, string>,
): UploadParseFailure {
  return {
    ok: false,
    status: 400,
    message: "Please fix the highlighted fields and re-attach your files.",
    fieldErrors,
    values,
  };
}

function validateClaimShape(raw: RawUpload, letterCount: number): void {
  for (const index of raw.files.keys()) {
    if (index >= letterCount) {
      throw new UploadRequestError(
        "The upload contains files for a document that was not submitted.",
      );
    }
  }
  for (const name of raw.fields.keys()) {
    const match = CLAIM_FIELD.exec(name);
    if (match && Number(match[1]) >= letterCount) {
      throw new UploadRequestError(
        "The upload contains fields for a document that was not submitted.",
      );
    }
  }
}

export async function parseClaimUpload(
  request: Request,
  policy: UploadPolicy,
  today = currentBusinessDate(new Date()),
): Promise<UploadParseResult<ParsedClaimUpload>> {
  let raw: RawUpload;
  try {
    raw = await readMultipart(request, policy, "claim");
  } catch (error) {
    const failure = failureFrom(error);
    if (failure) return failure;
    throw error;
  }

  try {
    const values = flattenFields(raw);
    const letterCount = parseLetterCount(raw);
    validateClaimShape(raw, letterCount);

    const matter = parseMatter(raw);
    const fieldErrors: Record<string, string> = { ...matter.errors };
    const letters: ParsedUploadLetter[] = [];

    for (let index = 0; index < letterCount; index += 1) {
      const parsed = parseLetter(raw, `letters.${index}.`, policy, today);
      Object.assign(fieldErrors, parsed.errors);
      if (parsed.letter) {
        letters.push({
          letter: parsed.letter,
          files: parsed.files,
          futureDateWarnings: parsed.warnings,
        });
      }
    }

    if (!matter.matter || letters.length !== letterCount) {
      await discardStagedUploads(allStaged(raw));
      return invalidFields(values, fieldErrors);
    }

    if (Object.keys(fieldErrors).length > 0) {
      await discardStagedUploads(allStaged(raw));
      return invalidFields(values, fieldErrors);
    }

    return {
      ok: true,
      value: { matter: matter.matter, letters, values },
    };
  } catch (error) {
    await discardStagedUploads(allStaged(raw));
    const failure = failureFrom(error);
    if (failure) return failure;
    throw error;
  }
}

export async function parseLetterUpload(
  request: Request,
  policy: UploadPolicy,
  today = currentBusinessDate(new Date()),
): Promise<UploadParseResult<ParsedLetterUpload>> {
  let raw: RawUpload;
  try {
    raw = await readMultipart(request, policy, "letter");
  } catch (error) {
    const failure = failureFrom(error);
    if (failure) return failure;
    throw error;
  }

  try {
    const values = flattenFields(raw);
    const parsed = parseLetter(raw, "", policy, today);

    if (!parsed.letter || Object.keys(parsed.errors).length > 0) {
      await discardStagedUploads(allStaged(raw));
      return invalidFields(values, parsed.errors);
    }

    return {
      ok: true,
      value: {
        letter: parsed.letter,
        files: parsed.files,
        futureDateWarnings: parsed.warnings,
      },
    };
  } catch (error) {
    await discardStagedUploads(allStaged(raw));
    const failure = failureFrom(error);
    if (failure) return failure;
    throw error;
  }
}

/**
 * Removes staged files created during a failed request. The path guard keeps a
 * forged StagedUpload object from deleting content outside the staging root.
 */
export async function discardStagedUploads(
  staged: readonly StagedUpload[],
): Promise<void> {
  const root = getStagingRoot();
  await Promise.all(
    staged.map(async (item) => {
      const tempPath = path.resolve(item.tempPath);
      if (!isInside(root, tempPath)) return;
      await rm(tempPath, { force: true }).catch(() => undefined);
    }),
  );
}
