import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { sanitizePathSegment } from "@/lib/storage-paths";
import { getDocumentsRoot } from "./local-store";
import { buildSharePointStoragePath } from "./sharepoint-path";
import type { DocumentStore } from "./store";

export const DOCUMENT_MIGRATION_MANIFEST_VERSION = 1;

export type MigrationScanStatus = "PENDING" | "CLEAN" | "INFECTED" | "FAILED";
export type MigrationProvider = "LOCAL" | "SHAREPOINT";

/** The subset of a Document row the migration needs, including its relations. */
export type MigrationDocument = {
  id: string;
  originalName: string;
  storagePath: string;
  storageProvider: MigrationProvider;
  storageKey: string | null;
  sha256: string;
  scanStatus: MigrationScanStatus;
  correspondence: {
    matterId: string;
    matter: {
      id: string;
      entity: { code: string };
      project: { code: string };
    };
  };
};

export type MigrationFindManyArgs = {
  where: { storageProvider: "LOCAL" };
  orderBy: { id: "asc" };
  select: {
    id: true;
    originalName: true;
    storagePath: true;
    storageProvider: true;
    storageKey: true;
    sha256: true;
    scanStatus: true;
    correspondence: {
      select: {
        matterId: true;
        matter: {
          select: {
            id: true;
            entity: { select: { code: true } };
            project: { select: { code: true } };
          };
        };
      };
    };
  };
};

export type MigrationUpdateArgs = {
  where: { id: string };
  data: {
    storageProvider: MigrationProvider;
    storageKey: string | null;
  };
};

export type MigrationFindUniqueArgs = {
  where: { id: string };
};

/**
 * The migration only needs these three operations. Keeping the database
 * dependency narrow lets unit tests use a plain fake while the CLI passes the
 * generated Prisma client.
 */
export type MigrationDatabase = {
  document: {
    findMany(args: MigrationFindManyArgs): Promise<MigrationDocument[]>;
    findUnique(
      args: MigrationFindUniqueArgs,
    ): Promise<MigrationDocument | null>;
    update(args: MigrationUpdateArgs): Promise<unknown>;
  };
};

export type DocumentMigrationPlanEntry = {
  documentId: string;
  storagePath?: string;
  localPath?: string;
  expectedSha256: string;
  status: "planned" | "skipped";
  reason?: string;
};

export type DocumentMigrationManifestStatus =
  "uploaded" | "verified" | "migrated" | "failed";

/** Persisted exactly as written: no Graph URL, credential, token or local path. */
export type DocumentMigrationManifestEntry = {
  documentId: string;
  storagePath: string;
  expectedSha256: string;
  uploadedItemId: string | null;
  verifiedSha256: string | null;
  status: DocumentMigrationManifestStatus;
  at: string;
};

export type DocumentMigrationManifest = {
  version: typeof DOCUMENT_MIGRATION_MANIFEST_VERSION;
  entries: DocumentMigrationManifestEntry[];
};

export type DocumentMigrationResultStatus =
  "planned" | "migrated" | "resumed" | "reverted" | "skipped" | "failed";

export type DocumentMigrationResult = {
  documentId: string;
  status: DocumentMigrationResultStatus;
  reason?: string;
  storagePath?: string;
  uploadedItemId?: string | null;
};

export type DocumentMigrationSummary = {
  dryRun: boolean;
  total: number;
  planned: number;
  migrated: number;
  resumed: number;
  skipped: number;
  failed: number;
  results: DocumentMigrationResult[];
};

export type DocumentRevertSummary = {
  dryRun: boolean;
  total: number;
  reverted: number;
  wouldRevert: number;
  skipped: number;
  failed: number;
  results: DocumentMigrationResult[];
};

export type MigrateDocumentsOptions = {
  dryRun?: boolean;
  limit?: number;
  manifestPath?: string;
  store: DocumentStore;
  db: MigrationDatabase;
  /** Defaults to DOCUMENTS_ROOT. */
  localRoot?: string;
};

export type RevertDocumentsOptions = {
  dryRun?: boolean;
  manifestPath: string;
  db: MigrationDatabase;
  /** Defaults to DOCUMENTS_ROOT. */
  localRoot?: string;
};

export async function sha256File(filePath: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(filePath)) {
    hash.update(chunk);
  }
  return hash.digest("hex");
}

async function sha256Stream(
  stream: ReadableStream<Uint8Array>,
): Promise<string> {
  const hash = createHash("sha256");
  const reader = stream.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      hash.update(value);
    }
  } finally {
    reader.releaseLock();
  }
  return hash.digest("hex");
}

function isInsideRoot(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return (
    relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative)
  );
}

function resolveLocalDocument(localRoot: string, storagePath: string): string {
  if (
    typeof storagePath !== "string" ||
    storagePath.length === 0 ||
    storagePath.startsWith("/") ||
    storagePath.startsWith("\\") ||
    path.isAbsolute(storagePath)
  ) {
    throw new Error("The local document path is not relative.");
  }

  const root = path.resolve(localRoot);
  const fullPath = path.resolve(root, storagePath);
  if (!isInsideRoot(root, fullPath)) {
    throw new Error("The local document path escapes the documents root.");
  }

  const normalized = path.posix
    .normalize(storagePath.replace(/\\/g, "/"))
    .toLowerCase();
  if (normalized.split("/").includes(".quarantine")) {
    throw new Error("Quarantine files are not migrated.");
  }

  return fullPath;
}

function buildTargetPath(document: MigrationDocument): string {
  const matter = document.correspondence.matter;
  return buildSharePointStoragePath({
    entityCode: matter.entity.code,
    projectCode: matter.project.code,
    matterId: matter.id,
    fileName: `${sanitizePathSegment(document.id)}_${sanitizePathSegment(
      document.originalName,
    )}`,
  });
}

/**
 * Plans the exact Graph destination from server-owned relations. The stored
 * local/display path is used only for reading the original, never as the
 * Graph destination.
 */
export function planDocumentMigration(input: {
  documents: MigrationDocument[];
  localRoot: string;
}): DocumentMigrationPlanEntry[] {
  return input.documents.map((document) => {
    const base = {
      documentId: document.id,
      expectedSha256: document.sha256.toLowerCase(),
    };

    if (document.scanStatus !== "CLEAN") {
      return {
        ...base,
        status: "skipped" as const,
        reason: `scanStatus:${document.scanStatus}`,
      };
    }

    if (document.storageProvider !== "LOCAL") {
      return {
        ...base,
        status: "skipped" as const,
        reason: "already_migrated",
      };
    }

    try {
      return {
        ...base,
        localPath: resolveLocalDocument(input.localRoot, document.storagePath),
        storagePath: buildTargetPath(document),
        status: "planned" as const,
      };
    } catch (error) {
      return {
        ...base,
        status: "skipped" as const,
        reason:
          error instanceof Error ? error.message : "invalid_document_path",
      };
    }
  });
}

const MANIFEST_STATUSES: ReadonlySet<string> = new Set([
  "uploaded",
  "verified",
  "migrated",
  "failed",
]);

function parseManifestEntry(value: unknown): DocumentMigrationManifestEntry {
  if (!value || typeof value !== "object") {
    throw new Error("Document migration manifest entries must be objects.");
  }
  const entry = value as Record<string, unknown>;
  const uploadedItemId = entry.uploadedItemId ?? null;
  const verifiedSha256 = entry.verifiedSha256 ?? null;
  if (
    typeof entry.documentId !== "string" ||
    typeof entry.storagePath !== "string" ||
    typeof entry.expectedSha256 !== "string" ||
    typeof entry.at !== "string" ||
    typeof entry.status !== "string" ||
    !MANIFEST_STATUSES.has(entry.status) ||
    (uploadedItemId !== null && typeof uploadedItemId !== "string") ||
    (verifiedSha256 !== null && typeof verifiedSha256 !== "string")
  ) {
    throw new Error("Document migration manifest entry is invalid.");
  }

  return {
    documentId: entry.documentId,
    storagePath: entry.storagePath,
    expectedSha256: entry.expectedSha256,
    uploadedItemId,
    verifiedSha256,
    status: entry.status as DocumentMigrationManifestStatus,
    at: entry.at,
  };
}

async function loadManifest(
  manifestPath: string,
  allowMissing: boolean,
): Promise<DocumentMigrationManifest> {
  let raw: string;
  try {
    raw = await readFile(path.resolve(manifestPath), "utf8");
  } catch (error) {
    if (allowMissing && (error as NodeJS.ErrnoException).code === "ENOENT") {
      return {
        version: DOCUMENT_MIGRATION_MANIFEST_VERSION,
        entries: [],
      };
    }
    throw new Error("Document migration manifest could not be read.");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("Document migration manifest is not valid JSON.");
  }

  if (Array.isArray(parsed)) {
    return {
      version: DOCUMENT_MIGRATION_MANIFEST_VERSION,
      entries: parsed.map(parseManifestEntry),
    };
  }
  if (!parsed || typeof parsed !== "object") {
    throw new Error("Document migration manifest is invalid.");
  }
  const document = parsed as Record<string, unknown>;
  if (
    document.version !== DOCUMENT_MIGRATION_MANIFEST_VERSION ||
    !Array.isArray(document.entries)
  ) {
    throw new Error("Unsupported document migration manifest version.");
  }

  return {
    version: DOCUMENT_MIGRATION_MANIFEST_VERSION,
    entries: document.entries.map(parseManifestEntry),
  };
}

export async function readDocumentMigrationManifest(
  manifestPath: string,
): Promise<DocumentMigrationManifest> {
  return loadManifest(manifestPath, false);
}

async function writeManifest(
  manifestPath: string,
  entries: DocumentMigrationManifestEntry[],
): Promise<void> {
  const resolved = path.resolve(manifestPath);
  await mkdir(path.dirname(resolved), { recursive: true });
  const temporary = `${resolved}.${process.pid}.${Date.now()}.tmp`;
  const manifest: DocumentMigrationManifest = {
    version: DOCUMENT_MIGRATION_MANIFEST_VERSION,
    entries,
  };

  try {
    await writeFile(
      temporary,
      `${JSON.stringify(manifest, null, 2)}\n`,
      "utf8",
    );
    await rename(temporary, resolved);
  } catch {
    await rm(temporary, { force: true }).catch(() => undefined);
    throw new Error("Document migration manifest could not be written.");
  }
}

function upsertEntry(
  entries: DocumentMigrationManifestEntry[],
  entry: DocumentMigrationManifestEntry,
): void {
  const index = entries.findIndex(
    (existing) => existing.documentId === entry.documentId,
  );
  if (index >= 0) {
    entries[index] = entry;
  } else {
    entries.push(entry);
  }
}

function manifestEntry(
  plan: DocumentMigrationPlanEntry,
  status: DocumentMigrationManifestStatus,
  uploadedItemId: string | null,
  verifiedSha256: string | null,
): DocumentMigrationManifestEntry {
  return {
    documentId: plan.documentId,
    storagePath: plan.storagePath!,
    expectedSha256: plan.expectedSha256,
    uploadedItemId,
    verifiedSha256,
    status,
    at: new Date().toISOString(),
  };
}

async function persistEntry(
  manifestPath: string | undefined,
  entries: DocumentMigrationManifestEntry[],
  entry: DocumentMigrationManifestEntry,
): Promise<void> {
  if (!manifestPath) return;
  upsertEntry(entries, entry);
  await writeManifest(manifestPath, entries);
}

async function removeNewlyUploadedItem(
  store: DocumentStore,
  itemId: string,
): Promise<boolean> {
  try {
    await store.remove(itemId);
    return true;
  } catch {
    return false;
  }
}

async function migratePlannedEntry(
  plan: DocumentMigrationPlanEntry,
  input: {
    store: DocumentStore;
    db: MigrationDatabase;
    manifestPath?: string;
    manifestEntries: DocumentMigrationManifestEntry[];
  },
): Promise<DocumentMigrationResult> {
  const { store, db, manifestPath, manifestEntries } = input;
  const expected = plan.expectedSha256;
  const previous = manifestEntries.find(
    (entry) => entry.documentId === plan.documentId,
  );
  const reusable =
    Boolean(previous) &&
    previous!.storagePath === plan.storagePath &&
    previous!.expectedSha256 === expected &&
    typeof previous!.uploadedItemId === "string" &&
    (previous!.verifiedSha256 === null ||
      previous!.verifiedSha256 === expected);
  const canLookup = typeof store.findByStoragePath === "function";

  let targetItemId: string | null = null;
  if (canLookup) {
    try {
      targetItemId =
        (await store.findByStoragePath!(plan.storagePath!))?.key ?? null;
    } catch {
      return {
        documentId: plan.documentId,
        status: "failed",
        reason: "target_lookup_failed",
        storagePath: plan.storagePath,
      };
    }
  }

  let uploadedItemId: string;
  let resumed = false;
  let deleteOnMismatch = false;

  if (canLookup && targetItemId) {
    // A previous crash can leave the exact target item with no manifest entry.
    // Adopt it only after the full hash check below.
    uploadedItemId = targetItemId;
    resumed = true;
  } else if (!canLookup && reusable) {
    uploadedItemId = previous!.uploadedItemId!;
    resumed = true;
    deleteOnMismatch = previous!.verifiedSha256 === null;
  } else {
    let localHash: string;
    try {
      localHash = await sha256File(plan.localPath!);
    } catch {
      return {
        documentId: plan.documentId,
        status: "failed",
        reason: "local_missing",
        storagePath: plan.storagePath,
      };
    }
    if (localHash !== expected) {
      return {
        documentId: plan.documentId,
        status: "failed",
        reason: "local_hash_mismatch",
        storagePath: plan.storagePath,
      };
    }

    try {
      const uploaded = await store.put({
        localPath: plan.localPath!,
        storagePath: plan.storagePath!,
        sha256: expected,
      });
      uploadedItemId = uploaded.key;
      deleteOnMismatch = true;
    } catch {
      return {
        documentId: plan.documentId,
        status: "failed",
        reason: "upload_failed",
        storagePath: plan.storagePath,
      };
    }

    try {
      await persistEntry(
        manifestPath,
        manifestEntries,
        manifestEntry(plan, "uploaded", uploadedItemId, null),
      );
    } catch (error) {
      await removeNewlyUploadedItem(store, uploadedItemId);
      throw error;
    }
  }

  let remoteHash: string;
  try {
    remoteHash = await sha256Stream(await store.open(uploadedItemId));
  } catch {
    remoteHash = "";
  }

  if (remoteHash !== expected) {
    // Delete only an item this run uploaded, or an unverified manifest item
    // when no path lookup is available. A pre-existing target or a previously
    // verified item is left for an operator to inspect.
    const removed = deleteOnMismatch
      ? await removeNewlyUploadedItem(store, uploadedItemId)
      : false;
    const priorEvidence =
      previous?.uploadedItemId === uploadedItemId
        ? previous.verifiedSha256
        : null;
    await persistEntry(
      manifestPath,
      manifestEntries,
      manifestEntry(
        plan,
        "failed",
        removed ? null : uploadedItemId,
        removed ? null : priorEvidence,
      ),
    );

    return {
      documentId: plan.documentId,
      status: "failed",
      reason: targetItemId ? "target_mismatch" : "remote_hash_mismatch",
      storagePath: plan.storagePath,
      uploadedItemId: removed ? null : uploadedItemId,
    };
  }

  await persistEntry(
    manifestPath,
    manifestEntries,
    manifestEntry(plan, "verified", uploadedItemId, expected),
  );

  try {
    await db.document.update({
      where: { id: plan.documentId },
      data: { storageProvider: "SHAREPOINT", storageKey: uploadedItemId },
    });
  } catch {
    return {
      documentId: plan.documentId,
      status: "failed",
      reason: "database_update_failed",
      storagePath: plan.storagePath,
      uploadedItemId,
    };
  }

  await persistEntry(
    manifestPath,
    manifestEntries,
    manifestEntry(plan, "migrated", uploadedItemId, expected),
  );

  return {
    documentId: plan.documentId,
    status: resumed ? "resumed" : "migrated",
    storagePath: plan.storagePath,
    uploadedItemId,
  };
}

/**
 * Migrates verified-CLEAN LOCAL documents to SharePoint. It defaults to a
 * dry run; every durable change is limited to Graph + Document provider/key.
 * Local originals are never removed.
 */
export async function migrateDocuments(
  options: MigrateDocumentsOptions,
): Promise<DocumentMigrationSummary> {
  const dryRun = options.dryRun ?? true;
  if (
    options.limit !== undefined &&
    (!Number.isInteger(options.limit) || options.limit < 0)
  ) {
    throw new Error("The migration limit must be a non-negative integer.");
  }
  if (options.store.provider !== "SHAREPOINT") {
    throw new Error("Document migration requires a SharePoint document store.");
  }

  const localRoot = options.localRoot ?? getDocumentsRoot();
  const documents = await options.db.document.findMany({
    where: { storageProvider: "LOCAL" },
    orderBy: { id: "asc" },
    select: {
      id: true,
      originalName: true,
      storagePath: true,
      storageProvider: true,
      storageKey: true,
      sha256: true,
      scanStatus: true,
      correspondence: {
        select: {
          matterId: true,
          matter: {
            select: {
              id: true,
              entity: { select: { code: true } },
              project: { select: { code: true } },
            },
          },
        },
      },
    },
  });

  const plan = planDocumentMigration({ documents, localRoot });
  const eligible = plan.filter((entry) => entry.status === "planned");
  const limited = eligible.slice(0, options.limit ?? eligible.length);
  const skipped = plan.filter((entry) => entry.status === "skipped");
  const overLimit = eligible.slice(limited.length);
  const results: DocumentMigrationResult[] = [
    ...skipped.map((entry) => ({
      documentId: entry.documentId,
      status: "skipped" as const,
      reason: entry.reason,
    })),
    ...overLimit.map((entry) => ({
      documentId: entry.documentId,
      status: "skipped" as const,
      reason: "limit",
    })),
    ...limited.map((entry) => ({
      documentId: entry.documentId,
      status: "planned" as const,
      storagePath: entry.storagePath,
    })),
  ];

  const summary: DocumentMigrationSummary = {
    dryRun,
    total: documents.length,
    planned: dryRun ? 0 : limited.length,
    migrated: 0,
    resumed: 0,
    skipped: skipped.length + overLimit.length,
    failed: 0,
    results,
  };

  if (dryRun) {
    for (const entry of limited) {
      let reason: string | undefined;
      try {
        const localHash = await sha256File(entry.localPath!);
        if (localHash !== entry.expectedSha256) reason = "local_hash_mismatch";
      } catch {
        reason = "local_missing";
      }

      const index = summary.results.findIndex(
        (item) =>
          item.documentId === entry.documentId && item.status === "planned",
      );
      if (reason) {
        summary.failed += 1;
        if (index >= 0) {
          summary.results[index] = {
            documentId: entry.documentId,
            status: "failed",
            reason,
            storagePath: entry.storagePath,
          };
        }
      } else {
        summary.planned += 1;
      }
    }
    return summary;
  }

  let manifestEntries: DocumentMigrationManifestEntry[] = [];
  if (options.manifestPath) {
    manifestEntries = (await loadManifest(options.manifestPath, true)).entries;
  }

  for (const entry of limited) {
    const result = await migratePlannedEntry(entry, {
      store: options.store,
      db: options.db,
      manifestPath: options.manifestPath,
      manifestEntries,
    });
    const index = summary.results.findIndex(
      (item) =>
        item.documentId === entry.documentId && item.status === "planned",
    );
    if (index >= 0) summary.results[index] = result;

    if (result.status === "migrated") summary.migrated += 1;
    else if (result.status === "resumed") {
      summary.migrated += 1;
      summary.resumed += 1;
    } else if (result.status === "failed") summary.failed += 1;
    else summary.skipped += 1;
  }

  return summary;
}

/**
 * Reverts manifest-listed documents to LOCAL only after the local original's
 * hash matches the migration's recorded hash. A failed check leaves the
 * SharePoint pointer untouched.
 */
export async function revertDocumentsToLocal(
  options: RevertDocumentsOptions,
): Promise<DocumentRevertSummary> {
  const dryRun = options.dryRun ?? true;
  const localRoot = options.localRoot ?? getDocumentsRoot();
  const manifest = await readDocumentMigrationManifest(options.manifestPath);
  const summary: DocumentRevertSummary = {
    dryRun,
    total: manifest.entries.length,
    reverted: 0,
    wouldRevert: 0,
    skipped: 0,
    failed: 0,
    results: [],
  };

  for (const entry of manifest.entries) {
    const document = await options.db.document.findUnique({
      where: { id: entry.documentId },
    });
    const push = (
      status: DocumentMigrationResultStatus,
      reason?: string,
    ): void => {
      summary.results.push({ documentId: entry.documentId, status, reason });
    };

    if (!document) {
      summary.skipped += 1;
      push("skipped", "document_not_found");
      continue;
    }
    if (document.storageProvider !== "SHAREPOINT") {
      summary.skipped += 1;
      push("skipped", "already_local");
      continue;
    }
    if (!entry.uploadedItemId || document.storageKey !== entry.uploadedItemId) {
      summary.skipped += 1;
      push("skipped", "provider_key_mismatch");
      continue;
    }
    if (document.sha256.toLowerCase() !== entry.expectedSha256.toLowerCase()) {
      summary.failed += 1;
      push("failed", "document_hash_mismatch");
      continue;
    }

    let localHash: string;
    try {
      localHash = await sha256File(
        resolveLocalDocument(localRoot, document.storagePath),
      );
    } catch {
      summary.failed += 1;
      push("failed", "local_missing");
      continue;
    }
    if (localHash !== entry.expectedSha256.toLowerCase()) {
      summary.failed += 1;
      push("failed", "local_hash_mismatch");
      continue;
    }

    if (dryRun) {
      summary.wouldRevert += 1;
      push("skipped", "dry_run");
      continue;
    }

    try {
      await options.db.document.update({
        where: { id: document.id },
        data: { storageProvider: "LOCAL", storageKey: null },
      });
    } catch {
      summary.failed += 1;
      push("failed", "database_update_failed");
      continue;
    }

    summary.reverted += 1;
    push("reverted");
  }

  return summary;
}
