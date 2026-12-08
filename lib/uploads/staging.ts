import "server-only";

import { Buffer } from "node:buffer";
import { createHash, randomUUID } from "node:crypto";
import {
  constants as fsConstants,
  createReadStream,
  existsSync,
  statSync,
} from "node:fs";
import type { FileHandle } from "node:fs/promises";
import { copyFile, mkdir, open, rm, stat } from "node:fs/promises";
import path from "node:path";
import {
  isClamavConfigured,
  isLocalScanFallbackAllowed,
  scanStagedFile,
} from "@/lib/clamav";
import {
  getDocumentsRoot,
  isInside,
  QUARANTINE_DIRNAME,
  resolveQuarantinePath,
} from "@/lib/documents/local-store";
import {
  getConfiguredStorageProvider,
  getDocumentStore,
  type StorageProvider,
} from "@/lib/documents/store";
import { buildSharePointStoragePath } from "@/lib/documents/sharepoint-path";
import { sanitizePathSegment } from "@/lib/storage-paths";
import {
  sanitizeOriginalName,
  type MultipartFilePart,
} from "@/lib/uploads/multipart";
import type { UploadPolicy } from "@/lib/uploads/policy";
import {
  ALLOWED_FILE_EXTENSIONS,
  detectMimeType,
  getFileExtension,
  normalizeFileExtensions,
} from "@/lib/validation/files";

/** Mirrors the Prisma ScanStatus enum; kept local so callers need no generated import. */
export type ScanStatus = "PENDING" | "CLEAN" | "INFECTED" | "FAILED";

export type UploadMeta = {
  /** Server-owned Entity.code used as the first SharePoint folder. */
  entityCode: string;
  projectCode: string;
  matterNumber: string;
  /** Server-owned Matter.id used by the SharePoint hierarchy. */
  matterId: string;
  correspondenceId: string;
  documentId: string;
};

export type SavedUpload = {
  storagePath: string;
  storageProvider: StorageProvider;
  storageKey?: string;
  originalName: string;
  sizeBytes: bigint;
  mimeType: string;
  sha256: string;
  /** Persist this on the Document record so only CLEAN files are downloadable. */
  scanStatus?: ScanStatus;
  /** "clamav" or "local-signature", for audit/debugging. */
  scanMode?: string;
};

export type StagedUpload = {
  tempPath: string;
  originalName: string;
  sizeBytes: number;
  sha256: string;
};

/**
 * The allowlist that accepted a staged file. Kept outside the public
 * StagedUpload shape so callers see exactly tempPath/originalName/sizeBytes/
 * sha256; callers constructing a StagedUpload directly use the app defaults.
 */
const stagedAllowlists = new WeakMap<StagedUpload, string[]>();

const SENTINEL_FILENAME = ".healthcheck";
const STAGING_FILE_SUFFIX = ".part";

function readEnv(name: string): string | undefined {
  return /*turbopackIgnore: true*/ process.env[name]?.trim() || undefined;
}

export function getStagingRoot(): string {
  return path.resolve(readEnv("STAGING_ROOT") || "./storage/staging");
}

/** True when a permitted scanner mode is available for the selected provider. */
export function isUploadScanningAvailable(): boolean {
  const provider = getConfiguredStorageProvider();
  const rootConfigured =
    provider === "SHAREPOINT" ||
    Boolean(readEnv("DOCUMENTS_ROOT")) ||
    existsSync(getDocumentsRoot());
  // clamd when configured; the local EICAR fallback only in development/test.
  return (
    rootConfigured && (isClamavConfigured() || isLocalScanFallbackAllowed())
  );
}

/**
 * Mount health: the rclone mount is usable only when its sentinel is visible.
 * The file is intentionally small and is never used as a document.
 */
export function isDocumentStoreAvailable(): boolean {
  if (getConfiguredStorageProvider() === "SHAREPOINT") {
    // Graph availability is checked by the provider's healthy()/put(); the
    // local mount sentinel is irrelevant to a remote document library.
    return true;
  }
  try {
    return statSync(path.join(getDocumentsRoot(), SENTINEL_FILENAME)).isFile();
  } catch {
    return false;
  }
}

export function buildRelativePath(
  meta: UploadMeta,
  fileName: string,
  prefix = "",
): string {
  const segments = [
    prefix,
    sanitizePathSegment(meta.entityCode),
    sanitizePathSegment(meta.projectCode),
    sanitizePathSegment(meta.matterNumber),
    sanitizePathSegment(meta.correspondenceId),
    `${sanitizePathSegment(meta.documentId)}_${sanitizePathSegment(fileName)}`,
  ].filter(Boolean);
  return segments.join("/");
}

/**
 * The destination is always derived from server-owned metadata. Callers never
 * supply a path and cannot redirect an upload outside the provider hierarchy.
 */
export function buildUploadStoragePath(
  meta: UploadMeta,
  fileName: string,
  provider: StorageProvider,
): string {
  if (provider === "SHAREPOINT") {
    return buildSharePointStoragePath({
      entityCode: meta.entityCode,
      projectCode: meta.projectCode,
      matterId: meta.matterId,
      fileName: `${sanitizePathSegment(meta.documentId)}_${sanitizePathSegment(fileName)}`,
    });
  }
  return buildRelativePath(meta, fileName);
}

function validateAllowedExtension(
  fileName: string,
  policy: UploadPolicy,
): string[] {
  const allowedExtensions = normalizeFileExtensions(policy.allowedExtensions);
  const extension = getFileExtension(fileName);
  if (!allowedExtensions.includes(extension)) {
    throw new Error(
      `"${fileName}" is not an allowed file type. Allowed: ${allowedExtensions.join(", ")}.`,
    );
  }
  return allowedExtensions;
}

function fileTooLarge(fileName: string, policy: UploadPolicy): Error {
  return new Error(
    `"${fileName}" is larger than ${policy.maxFileSizeBytes / 1024 / 1024} MB.`,
  );
}

function totalTooLarge(policy: UploadPolicy): Error {
  return new Error(
    `Uploads must be under ${policy.maxTotalBytes / 1024 / 1024} MB.`,
  );
}

/**
 * Streams one upload source to a unique staging file, hashing as it writes.
 * The source is read one chunk at a time and each write is awaited before the
 * next read, so a slow disk applies backpressure to the request body. Any
 * failure cancels the source and removes the partial staging file.
 */
async function stageStream(
  stream: ReadableStream<Uint8Array>,
  originalName: string,
  policy: UploadPolicy,
  allowedExtensions: string[],
): Promise<StagedUpload> {
  await mkdir(getStagingRoot(), { recursive: true });
  const tempPath = path.join(
    getStagingRoot(),
    `${randomUUID()}${STAGING_FILE_SUFFIX}`,
  );

  let handle: FileHandle | undefined;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let created = false;
  let success = false;

  try {
    handle = await open(tempPath, "wx");
    created = true;
    reader = stream.getReader();

    const hash = createHash("sha256");
    let sizeBytes = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      const chunk = Buffer.from(value);
      sizeBytes += chunk.length;
      if (sizeBytes > policy.maxFileSizeBytes) {
        throw fileTooLarge(originalName, policy);
      }
      if (sizeBytes > policy.maxTotalBytes) {
        throw totalTooLarge(policy);
      }
      hash.update(chunk);

      let offset = 0;
      while (offset < chunk.length) {
        const { bytesWritten } = await handle.write(
          chunk,
          offset,
          chunk.length - offset,
        );
        if (bytesWritten <= 0) throw new Error("Could not write the upload.");
        offset += bytesWritten;
      }
    }

    if (sizeBytes === 0) {
      throw new Error(`"${originalName}" is empty.`);
    }

    const result: StagedUpload = {
      tempPath,
      originalName,
      sizeBytes,
      sha256: hash.digest("hex"),
    };
    stagedAllowlists.set(result, allowedExtensions);

    // Close before returning so a flush failure is reported and cleaned up
    // instead of being swallowed by the finally block.
    await handle.close();
    handle = undefined;
    success = true;
    return result;
  } finally {
    if (reader) {
      if (!success) {
        try {
          await reader.cancel();
        } catch {
          // The source may already be errored or closed.
        }
      }
      try {
        reader.releaseLock();
      } catch {
        // Releasing an already-released reader is harmless.
      }
    }
    if (handle) {
      try {
        await handle.close();
      } catch {
        // Preserve the original staging error.
      }
    }
    if (!success && created) {
      await rm(tempPath, { force: true }).catch(() => undefined);
    }
  }
}

/** Stages one parsed file part without ever buffering the whole request file. */
export async function stageUploadPart(
  part: MultipartFilePart,
  policy: UploadPolicy,
): Promise<StagedUpload> {
  if (part.type !== "file") {
    throw new Error("Only file parts can be staged.");
  }

  const originalName = sanitizeOriginalName(part.filename);
  const allowedExtensions = validateAllowedExtension(originalName, policy);
  return stageStream(part.stream, originalName, policy, allowedExtensions);
}

/** Compatibility wrapper for callers that already hold a Web `File`. */
export async function stageFile(
  file: File,
  policy: UploadPolicy,
): Promise<StagedUpload> {
  const originalName = sanitizeOriginalName(file.name);
  const allowedExtensions = validateAllowedExtension(originalName, policy);

  if (file.size === 0) {
    throw new Error(`"${originalName}" is empty.`);
  }
  if (file.size > policy.maxFileSizeBytes) {
    throw fileTooLarge(originalName, policy);
  }
  if (file.size > policy.maxTotalBytes) {
    throw totalTooLarge(policy);
  }

  return stageStream(file.stream(), originalName, policy, allowedExtensions);
}

async function readHeadAndTail(
  filePath: string,
  headBytes = 64 * 1024,
  tailBytes = 256 * 1024,
): Promise<{ head: Buffer; tail: Buffer }> {
  const size = (await stat(filePath)).size;
  const handle = await open(filePath, "r");
  try {
    const head = Buffer.alloc(Math.min(headBytes, size));
    await handle.read(head, 0, head.length, 0);

    const tailLength = Math.min(tailBytes, Math.max(0, size - head.length));
    const tail = Buffer.alloc(tailLength);
    await handle.read(tail, 0, tailLength, size - tailLength);
    return { head, tail };
  } finally {
    await handle.close();
  }
}

async function hashFile(filePath: string): Promise<{
  sizeBytes: number;
  sha256: string;
}> {
  const hash = createHash("sha256");
  let sizeBytes = 0;
  for await (const chunk of createReadStream(filePath)) {
    const buffer = Buffer.from(chunk);
    sizeBytes += buffer.length;
    hash.update(buffer);
  }
  return { sizeBytes, sha256: hash.digest("hex") };
}

async function verifyHash(
  filePath: string,
  expected: { sizeBytes: number; sha256: string },
): Promise<void> {
  const actual = await hashFile(filePath);
  if (
    actual.sizeBytes !== expected.sizeBytes ||
    actual.sha256 !== expected.sha256
  ) {
    throw new Error("The upload failed size/hash verification.");
  }
}

/**
 * Validates a staged file's real MIME type, scans it, and only then promotes
 * it into the documents tree. Infected files move into `.quarantine` (never
 * served); scanner or verification failures throw and remove the staged copy.
 */
export async function commitStagedUpload(
  staged: StagedUpload,
  meta: UploadMeta,
): Promise<SavedUpload> {
  const tempPath = path.resolve(staged.tempPath);
  if (!isInside(getStagingRoot(), tempPath)) {
    throw new Error("Staged upload path escapes the staging root.");
  }

  let committed = false;

  try {
    if (!isUploadScanningAvailable()) {
      throw new Error(
        "Uploads are unavailable until malware scanning is enabled.",
      );
    }
    if (!isDocumentStoreAvailable()) {
      throw new Error(
        "The document store is temporarily unavailable. Uploads are blocked.",
      );
    }

    const fileStat = await stat(tempPath).catch(() => null);
    if (!fileStat?.isFile()) {
      throw new Error("The staged upload is missing.");
    }

    // Verify the staged bytes before reading MIME/scan or creating any
    // documents-tree directories, so tampering fails without side effects.
    await verifyHash(tempPath, staged);

    const allowedExtensions = normalizeFileExtensions(
      stagedAllowlists.get(staged) ?? ALLOWED_FILE_EXTENSIONS,
    );
    const { head, tail } = await readHeadAndTail(tempPath);
    const mimeType = detectMimeType(
      staged.originalName,
      head,
      tail,
      allowedExtensions,
    );

    const scan = await scanStagedFile(tempPath);
    if (scan.verdict === "INFECTED") {
      const quarantineRelative = buildRelativePath(
        meta,
        staged.originalName,
        QUARANTINE_DIRNAME,
      );
      const quarantinePath = resolveQuarantinePath(quarantineRelative);
      await mkdir(path.dirname(quarantinePath), { recursive: true });

      let copied = false;
      try {
        await copyFile(tempPath, quarantinePath, fsConstants.COPYFILE_EXCL);
        copied = true;
        await verifyHash(quarantinePath, staged);
      } catch (error) {
        if (copied) {
          await rm(quarantinePath, { force: true }).catch(() => undefined);
        }
        throw error;
      }

      await rm(tempPath, { force: true });
      committed = true;

      return {
        storagePath: quarantineRelative,
        storageProvider: "LOCAL",
        originalName: staged.originalName,
        sizeBytes: BigInt(staged.sizeBytes),
        mimeType,
        sha256: staged.sha256,
        scanStatus: "INFECTED",
        scanMode: scan.mode,
      };
    }

    const store = getDocumentStore();
    const storagePath = buildUploadStoragePath(
      meta,
      staged.originalName,
      store.provider,
    );
    const { key } = await store.put({
      localPath: tempPath,
      storagePath,
      sha256: staged.sha256,
    });

    await rm(tempPath, { force: true }).catch(() => undefined);
    committed = true;

    return {
      storagePath: store.provider === "SHAREPOINT" ? storagePath : key,
      storageProvider: store.provider,
      storageKey: key,
      originalName: staged.originalName,
      sizeBytes: BigInt(staged.sizeBytes),
      mimeType,
      sha256: staged.sha256,
      scanStatus: "CLEAN",
      scanMode: scan.mode,
    };
  } finally {
    if (!committed) {
      await rm(tempPath, { force: true }).catch(() => undefined);
    }
  }
}
