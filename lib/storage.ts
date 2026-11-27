import "server-only";

import { Buffer } from "node:buffer";
import { createHash, randomUUID } from "node:crypto";
import {
  constants as fsConstants,
  createReadStream,
  existsSync,
  statSync,
} from "node:fs";
import { copyFile, mkdir, open, rm, stat } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { scanStagedFile } from "@/lib/clamav";
import { sanitizePathSegment } from "@/lib/storage-paths";
import {
  ALLOWED_FILE_EXTENSIONS,
  MAX_FILE_BYTES,
  MAX_TOTAL_UPLOAD_BYTES,
  detectMimeType,
  getFileExtension,
} from "@/lib/validation/files";

/** Mirrors the Prisma ScanStatus enum; kept local so callers need no generated import. */
export type ScanStatus = "PENDING" | "CLEAN" | "INFECTED" | "FAILED";

export type UploadMeta = {
  entityCode: string;
  projectCode: string;
  matterNumber: string;
  correspondenceId: string;
  documentId: string;
};

export type SavedUpload = {
  storagePath: string;
  originalName: string;
  sizeBytes: bigint;
  mimeType: string;
  sha256: string;
  /** Persist this on the Document record so only CLEAN files are downloadable. */
  scanStatus?: ScanStatus;
  /** "clamav" or "local-signature", for audit/debugging. */
  scanMode?: string;
};

export type DocumentStream = {
  stream: ReadableStream<Uint8Array>;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
};

const QUARANTINE_DIRNAME = ".quarantine";
const SENTINEL_FILENAME = ".healthcheck";

function readEnv(name: string): string | undefined {
  return /*turbopackIgnore: true*/ process.env[name]?.trim() || undefined;
}

function getDocumentsRoot(): string {
  return path.resolve(readEnv("DOCUMENTS_ROOT") || "./storage/documents");
}

function getStagingRoot(): string {
  return path.resolve(readEnv("STAGING_ROOT") || "./storage/staging");
}

function getQuarantineRoot(): string {
  return path.join(getDocumentsRoot(), QUARANTINE_DIRNAME);
}

function isInside(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return (
    relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative)
  );
}

/** Accepts only paths strictly inside the documents root. */
function resolveInsideRoot(storagePath: string): string {
  const root = getDocumentsRoot();
  const fullPath = path.resolve(root, storagePath);

  if (!isInside(root, fullPath)) {
    throw new Error("Document path escapes the documents root.");
  }

  return fullPath;
}

/** Quarantine is under the documents root but is never served for download. */
function resolveQuarantinePath(storagePath: string): string {
  const fullPath = resolveInsideRoot(storagePath);
  if (!isInside(getQuarantineRoot(), fullPath)) {
    throw new Error("Document path escapes the quarantine folder.");
  }
  return fullPath;
}

function isQuarantineRelative(storagePath: string): boolean {
  const first = storagePath.split(/[\\/]/)[0];
  return first === QUARANTINE_DIRNAME;
}

/** True when a documents root has been configured or the local default exists. */
export function isUploadScanningAvailable(): boolean {
  const rootConfigured =
    Boolean(readEnv("DOCUMENTS_ROOT")) || existsSync(getDocumentsRoot());
  // A scanner mode is always available: clamd when configured, otherwise the
  // local EICAR fallback (see lib/clamav.ts).
  return rootConfigured;
}

/**
 * Mount health: the rclone mount is usable only when its sentinel is visible.
 * The file is intentionally small and is never used as a document.
 */
export function isDocumentStoreAvailable(): boolean {
  try {
    return statSync(path.join(getDocumentsRoot(), SENTINEL_FILENAME)).isFile();
  } catch {
    return false;
  }
}

function buildRelativePath(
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

async function streamToFile(
  file: File,
  targetPath: string,
): Promise<{ sizeBytes: number; sha256: string }> {
  const hash = createHash("sha256");
  let sizeBytes = 0;
  const reader = file.stream().getReader();
  const handle = await open(targetPath, "wx");

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      const chunk = Buffer.from(value);
      sizeBytes += chunk.length;
      if (sizeBytes > MAX_FILE_BYTES) {
        throw new Error(
          `"${file.name}" is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB.`,
        );
      }
      if (sizeBytes > MAX_TOTAL_UPLOAD_BYTES) {
        throw new Error(
          `Uploads must be under ${MAX_TOTAL_UPLOAD_BYTES / 1024 / 1024} MB.`,
        );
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

    return { sizeBytes, sha256: hash.digest("hex") };
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
    await handle.close();
  }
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

/**
 * Streams an upload to staging, validates it, scans it, and only then promotes
 * it into the documents tree. Infected files are moved into `.quarantine`
 * (never served); scanner failures throw so no unscanned file is accepted.
 */
export async function saveUpload(
  file: File,
  meta: UploadMeta,
): Promise<SavedUpload> {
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

  const extension = getFileExtension(file.name);
  if (!(ALLOWED_FILE_EXTENSIONS as readonly string[]).includes(extension)) {
    throw new Error(
      `"${file.name}" is not an allowed file type. Allowed: ${ALLOWED_FILE_EXTENSIONS.join(", ")}.`,
    );
  }
  if (file.size === 0) {
    throw new Error(`"${file.name}" is empty.`);
  }
  if (file.size > MAX_FILE_BYTES) {
    throw new Error(
      `"${file.name}" is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB.`,
    );
  }
  if (file.size > MAX_TOTAL_UPLOAD_BYTES) {
    throw new Error(
      `Uploads must be under ${MAX_TOTAL_UPLOAD_BYTES / 1024 / 1024} MB.`,
    );
  }

  await mkdir(getStagingRoot(), { recursive: true });
  const stagingPath = path.join(getStagingRoot(), `${randomUUID()}.part`);
  let staged = true;

  try {
    const stagedInfo = await streamToFile(file, stagingPath);

    const { head, tail } = await readHeadAndTail(stagingPath);
    const mimeType = detectMimeType(file.name, head, tail);

    const scan = await scanStagedFile(stagingPath);
    if (scan.verdict === "INFECTED") {
      const quarantineRelative = buildRelativePath(
        meta,
        file.name,
        QUARANTINE_DIRNAME,
      );
      const quarantinePath = resolveQuarantinePath(quarantineRelative);
      await mkdir(path.dirname(quarantinePath), { recursive: true });
      await copyFile(stagingPath, quarantinePath, fsConstants.COPYFILE_EXCL);
      await rm(stagingPath, { force: true });
      staged = false;

      return {
        storagePath: quarantineRelative,
        originalName: file.name,
        sizeBytes: BigInt(stagedInfo.sizeBytes),
        mimeType,
        sha256: stagedInfo.sha256,
        scanStatus: "INFECTED",
        scanMode: scan.mode,
      };
    }

    const storagePath = buildRelativePath(meta, file.name);
    const finalPath = resolveInsideRoot(storagePath);
    await mkdir(path.dirname(finalPath), { recursive: true });

    const tempPath = `${finalPath}.${randomUUID()}.tmp`;
    await copyFile(stagingPath, tempPath, fsConstants.COPYFILE_EXCL);
    try {
      const copied = await hashFile(tempPath);
      if (
        copied.sizeBytes !== stagedInfo.sizeBytes ||
        copied.sha256 !== stagedInfo.sha256
      ) {
        throw new Error("The copied upload failed size/hash verification.");
      }

      // "wx" atomically refuses to overwrite an existing document (FR-037).
      const placeholder = await open(finalPath, "wx");
      await placeholder.close();
      try {
        await copyFile(tempPath, finalPath);
        const written = await hashFile(finalPath);
        if (
          written.sizeBytes !== copied.sizeBytes ||
          written.sha256 !== copied.sha256
        ) {
          throw new Error("The stored upload failed size/hash verification.");
        }
      } catch (error) {
        await rm(finalPath, { force: true });
        throw error;
      }
    } finally {
      await rm(tempPath, { force: true });
    }

    await rm(stagingPath, { force: true });
    staged = false;

    return {
      storagePath,
      originalName: file.name,
      sizeBytes: BigInt(stagedInfo.sizeBytes),
      mimeType,
      sha256: stagedInfo.sha256,
      scanStatus: "CLEAN",
      scanMode: scan.mode,
    };
  } catch (error) {
    if (staged) {
      await rm(stagingPath, { force: true }).catch(() => undefined);
    }
    throw error;
  }
}

/** Removes a file written by `saveUpload` when the surrounding DB transaction fails. */
export async function discardUpload(storagePath: string): Promise<void> {
  const fullPath = isQuarantineRelative(storagePath)
    ? resolveQuarantinePath(storagePath)
    : resolveInsideRoot(storagePath);
  await rm(fullPath, { force: true });

  // Best-effort cleanup of an identically named staging leftover, if any.
  await rm(path.join(getStagingRoot(), path.basename(storagePath)), {
    force: true,
  }).catch(() => undefined);
}

export async function streamDocument(
  documentId: string,
): Promise<DocumentStream | null> {
  const { db } = await import("@/lib/db");
  const document = await db.document.findUnique({
    where: { id: documentId },
    select: { storagePath: true, originalName: true, mimeType: true },
  });

  if (!document || isQuarantineRelative(document.storagePath)) {
    return null;
  }

  const fullPath = (() => {
    try {
      return resolveInsideRoot(document.storagePath);
    } catch {
      return null;
    }
  })();
  if (!fullPath) return null;

  const fileStat = await stat(fullPath).catch(() => null);
  if (!fileStat?.isFile()) {
    return null;
  }

  return {
    stream: Readable.toWeb(
      createReadStream(fullPath),
    ) as ReadableStream<Uint8Array>,
    fileName: document.originalName,
    mimeType: document.mimeType,
    sizeBytes: fileStat.size,
  };
}
