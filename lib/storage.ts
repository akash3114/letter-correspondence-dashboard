import "server-only";

import { rm } from "node:fs/promises";
import path from "node:path";
import {
  isQuarantineRelative,
  resolveInsideRoot,
  resolveQuarantinePath,
} from "@/lib/documents/local-store";
import { getDocumentStore } from "@/lib/documents/store";
import { getUploadPolicy, type UploadPolicy } from "@/lib/uploads/policy";
import {
  commitStagedUpload,
  getStagingRoot,
  isDocumentStoreAvailable,
  isUploadScanningAvailable,
  stageFile,
  type SavedUpload,
  type UploadMeta,
} from "@/lib/uploads/staging";

export type {
  ScanStatus,
  SavedUpload,
  UploadMeta,
} from "@/lib/uploads/staging";
export { isDocumentStoreAvailable, isUploadScanningAvailable };

export type DocumentStream = {
  stream: ReadableStream<Uint8Array>;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
};

/**
 * Streams an upload to staging, validates it, scans it, and only then promotes
 * it into the documents tree. Infected files are moved into `.quarantine`
 * (never served); scanner failures throw so no unscanned file is accepted.
 */
export async function saveUpload(
  file: File,
  meta: UploadMeta,
  policy?: UploadPolicy,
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

  const resolvedPolicy = policy ?? (await getUploadPolicy());
  const staged = await stageFile(file, resolvedPolicy);
  return commitStagedUpload(staged, meta);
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

/**
 * Provider-aware rollback cleanup. SharePoint documents are addressed by item
 * id, never by a path or URL; a LOCAL document keeps using its storage path.
 */
export async function discardStoredUpload(
  saved: Pick<SavedUpload, "storagePath" | "storageProvider" | "storageKey">,
): Promise<void> {
  if (saved.storageProvider === "SHAREPOINT") {
    if (!saved.storageKey) return;
    await getDocumentStore("SHAREPOINT").remove(saved.storageKey);
    return;
  }
  await discardUpload(saved.storagePath);
}

export async function streamDocument(
  documentId: string,
): Promise<DocumentStream | null> {
  const { db } = await import("@/lib/db");
  const document = await db.document.findUnique({
    where: { id: documentId },
    select: {
      storageProvider: true,
      storageKey: true,
      storagePath: true,
      originalName: true,
      mimeType: true,
    },
  });

  if (!document) return null;

  // LOCAL records, including pre-Phase-4 rows with no storageKey, keep using
  // storagePath. A future SharePoint row must carry its own item key.
  const provider = document.storageProvider ?? "LOCAL";
  const key = provider === "LOCAL" ? document.storagePath : document.storageKey;

  if (!key || isQuarantineRelative(key)) return null;

  try {
    const store = getDocumentStore(provider);
    const fileStat = await store.stat(key);
    if (!fileStat) return null;

    return {
      stream: await store.open(key),
      fileName: document.originalName,
      mimeType: document.mimeType,
      sizeBytes: fileStat.sizeBytes,
    };
  } catch {
    return null;
  }
}
