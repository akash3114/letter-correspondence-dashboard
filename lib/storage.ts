import "server-only";

import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { sanitizePathSegment } from "@/lib/storage-paths";

/*
 * TEMPORARY STUB (PLAN.md §2.1, §12.1) — owned by Person A.
 * Writes uploads straight to a local `DOCUMENTS_ROOT` folder with no virus scan.
 * The real version streams to staging, scans with ClamAV and writes to the OneDrive
 * rclone mount. Keep the exported signatures so callers don't change.
 */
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
};

export type DocumentStream = {
  stream: ReadableStream<Uint8Array>;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
};

export function isUploadScanningAvailable(): boolean {
  return false;
}

function getDocumentsRoot(): string {
  return path.resolve(
    /*turbopackIgnore: true*/ process.env.DOCUMENTS_ROOT?.trim() ||
      "./storage/documents",
  );
}

function resolveInsideRoot(storagePath: string): string {
  const root = getDocumentsRoot();
  const fullPath = path.resolve(/*turbopackIgnore: true*/ root, storagePath);

  if (!fullPath.startsWith(root + path.sep)) {
    throw new Error("Document path escapes the documents root.");
  }

  return fullPath;
}

export async function saveUpload(
  file: File,
  meta: UploadMeta,
): Promise<SavedUpload> {
  if (!isUploadScanningAvailable()) {
    throw new Error(
      "Uploads are unavailable until malware scanning is enabled.",
    );
  }
  const bytes = Buffer.from(await file.arrayBuffer());
  const storagePath = [
    meta.entityCode,
    meta.projectCode,
    meta.matterNumber,
    meta.correspondenceId,
    `${meta.documentId}_${file.name}`,
  ]
    .map(sanitizePathSegment)
    .join("/");
  const fullPath = resolveInsideRoot(storagePath);

  await mkdir(path.dirname(fullPath), { recursive: true });
  // "wx" refuses to overwrite: every upload is a new document (FR-037).
  await writeFile(fullPath, bytes, { flag: "wx" });

  return {
    storagePath,
    originalName: file.name,
    sizeBytes: BigInt(bytes.byteLength),
    mimeType: file.type || "application/octet-stream",
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
}

/** Removes a file written by `saveUpload` when the surrounding DB transaction fails. */
export async function discardUpload(storagePath: string): Promise<void> {
  await rm(resolveInsideRoot(storagePath), { force: true });
}

export async function streamDocument(
  documentId: string,
): Promise<DocumentStream | null> {
  const { db } = await import("@/lib/db");
  const document = await db.document.findUnique({
    where: { id: documentId },
    select: { storagePath: true, originalName: true, mimeType: true },
  });

  if (!document) {
    return null;
  }

  const fullPath = resolveInsideRoot(document.storagePath);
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
