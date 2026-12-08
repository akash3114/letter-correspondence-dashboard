import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  planDocumentMigration,
  migrateDocuments,
  readDocumentMigrationManifest,
  revertDocumentsToLocal,
  type MigrationDatabase,
  type MigrationDocument,
} from "@/lib/documents/migration";
import type { DocumentStore } from "@/lib/documents/store";
import { parseMigrationArgs } from "@/scripts/migrate-documents-to-graph";
import { parseRevertArgs } from "@/scripts/revert-documents-to-local";

const MATTER_ID = "123e4567-e89b-42d3-a456-426614174000";
const ENTITY_CODE = "NHIT-EASTERN";
const PROJECT_CODE = "NH48";
// A legacy LOCAL source path; the first segment is historical and not a Graph hierarchy.
const LOCAL_STORAGE_PATH = "SPV/NH48/NH48-2026-0007/corr-1/doc-1_letter.pdf";
const TARGET_PATH = `NHIT-EASTERN/NH48/Claims/${MATTER_ID}/documents/doc-1_letter.pdf`;
const PDF_BYTES = Buffer.from(
  "%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n",
  "latin1",
);

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function streamOf(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(bytes));
      controller.close();
    },
  });
}

function document(
  overrides: Partial<MigrationDocument> = {},
): MigrationDocument {
  return {
    id: "doc-1",
    originalName: "letter.pdf",
    storagePath: LOCAL_STORAGE_PATH,
    storageProvider: "LOCAL",
    storageKey: null,
    sha256: sha256(PDF_BYTES),
    scanStatus: "CLEAN",
    correspondence: {
      matterId: MATTER_ID,
      matter: {
        id: MATTER_ID,
        entity: { code: ENTITY_CODE },
        project: { code: PROJECT_CODE },
      },
    },
    ...overrides,
  };
}

function manifestEntry(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    documentId: "doc-1",
    storagePath: TARGET_PATH,
    expectedSha256: sha256(PDF_BYTES),
    uploadedItemId: "item-resume",
    verifiedSha256: null,
    status: "uploaded",
    at: "2026-12-06T00:00:00.000Z",
    ...overrides,
  };
}

type FakeStore = {
  store: DocumentStore;
  calls: {
    put: ReturnType<typeof vi.fn>;
    open: ReturnType<typeof vi.fn>;
    stat: ReturnType<typeof vi.fn>;
    remove: ReturnType<typeof vi.fn>;
    healthy: ReturnType<typeof vi.fn>;
    findByStoragePath: ReturnType<typeof vi.fn>;
  };
  objects: Map<string, Buffer>;
};

function fakeStore(): FakeStore {
  const objects = new Map<string, Buffer>();
  const calls = {
    put: vi.fn(),
    open: vi.fn(),
    stat: vi.fn(),
    remove: vi.fn(),
    healthy: vi.fn(),
    findByStoragePath: vi.fn(),
  };

  calls.put.mockImplementation(
    async (input: {
      localPath: string;
      storagePath: string;
      sha256: string;
    }) => {
      const bytes = await readFile(input.localPath);
      if (sha256(bytes) !== input.sha256) {
        throw new Error("The document failed SHA-256 verification.");
      }
      const key = `item-${calls.put.mock.calls.length}`;
      objects.set(key, bytes);
      return { key };
    },
  );
  calls.open.mockImplementation(async (key: string) => {
    const bytes = objects.get(key);
    if (!bytes) throw new Error("The SharePoint item is missing.");
    return streamOf(bytes);
  });
  calls.stat.mockResolvedValue({ sizeBytes: PDF_BYTES.length });
  calls.remove.mockResolvedValue(undefined);
  calls.healthy.mockResolvedValue(true);
  calls.findByStoragePath.mockResolvedValue(null);

  return {
    store: {
      provider: "SHAREPOINT",
      put: calls.put,
      open: calls.open,
      stat: calls.stat,
      remove: calls.remove,
      healthy: calls.healthy,
    },
    calls,
    objects,
  };
}

function fakeDb(documents: MigrationDocument[]) {
  const findMany = vi.fn(async () => documents);
  const update = vi.fn(async () => ({ id: "doc-1" }));
  const findUnique = vi.fn(async ({ where }: { where: { id: string } }) => {
    return documents.find((item) => item.id === where.id) ?? null;
  });

  const db: MigrationDatabase = {
    document: { findMany, update, findUnique },
  };
  return { db, findMany, update, findUnique };
}

let root: string;
let documentsRoot: string;
let manifestPath: string;

async function writeLocalDocument(
  bytes: Uint8Array = PDF_BYTES,
  storagePath = LOCAL_STORAGE_PATH,
): Promise<void> {
  const target = path.join(documentsRoot, storagePath);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, bytes);
}

async function writeManifest(
  entries: Record<string, unknown>[],
): Promise<void> {
  await writeFile(
    manifestPath,
    `${JSON.stringify({ version: 1, entries }, null, 2)}\n`,
    "utf8",
  );
}

function readManifestEntry(
  manifest: Awaited<ReturnType<typeof readDocumentMigrationManifest>>,
  documentId = "doc-1",
) {
  return manifest.entries.find((entry) => entry.documentId === documentId);
}

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "letters-document-migration-"));
  documentsRoot = path.join(root, "documents");
  manifestPath = path.join(root, "migration-manifest.json");
  await mkdir(documentsRoot);
  vi.stubEnv("DOCUMENTS_ROOT", documentsRoot);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

describe("migration CLI arguments", () => {
  it("defaults to a dry run and requires explicit --execute", () => {
    expect(parseMigrationArgs([])).toMatchObject({ execute: false });
    expect(parseMigrationArgs(["--execute"]).execute).toBe(true);
    expect(parseMigrationArgs(["--execute", "--dry-run"]).execute).toBe(false);
    expect(parseRevertArgs([])).toMatchObject({ execute: false });
    expect(parseRevertArgs(["--execute"]).execute).toBe(true);
    expect(parseRevertArgs(["--execute", "--dry-run"]).execute).toBe(false);
  });

  it("parses manifest/limit and rejects invalid options", () => {
    expect(
      parseMigrationArgs([
        "--manifest",
        "./backups/manifest.json",
        "--limit",
        "2",
      ]),
    ).toMatchObject({
      manifestPath: "./backups/manifest.json",
      limit: 2,
    });
    expect(() => parseMigrationArgs(["--limit", "-1"])).toThrow(/limit/i);
    expect(() => parseMigrationArgs(["--limit", "1.5"])).toThrow(/limit/i);
    expect(() => parseMigrationArgs(["--limit", "0x10"])).toThrow(/limit/i);
    expect(() => parseMigrationArgs(["--manifest"])).toThrow(/manifest/i);
    expect(() => parseMigrationArgs(["--manifest", "-h"])).toThrow(/manifest/i);
    expect(() => parseMigrationArgs(["--unknown"])).toThrow(/unknown/i);
    expect(() => parseRevertArgs(["--manifest"])).toThrow(/manifest/i);
    expect(() => parseRevertArgs(["--manifest", "-h"])).toThrow(/manifest/i);
  });
});

describe("planDocumentMigration", () => {
  it("derives the exact SharePoint target from entity, project code and matter id", () => {
    const plan = planDocumentMigration({
      documents: [document()],
      localRoot: documentsRoot,
    });

    expect(plan).toHaveLength(1);
    expect(plan[0]).toMatchObject({
      documentId: "doc-1",
      storagePath: TARGET_PATH,
      localPath: path.join(documentsRoot, LOCAL_STORAGE_PATH),
      expectedSha256: sha256(PDF_BYTES),
      status: "planned",
    });
    expect(plan[0].storagePath).not.toContain("NH48-2026-0007");
  });

  it("skips non-CLEAN, already migrated and unsafe local paths", () => {
    const plan = planDocumentMigration({
      documents: [
        document({ id: "pending", scanStatus: "PENDING" }),
        document({ id: "infected", scanStatus: "INFECTED" }),
        document({ id: "failed", scanStatus: "FAILED" }),
        document({
          id: "remote",
          storageProvider: "SHAREPOINT",
          storageKey: "item-remote",
        }),
        document({ id: "escape", storagePath: "../outside.pdf" }),
      ],
      localRoot: documentsRoot,
    });

    expect(plan.map((entry) => entry.status)).toEqual([
      "skipped",
      "skipped",
      "skipped",
      "skipped",
      "skipped",
    ]);
    expect(plan.map((entry) => entry.reason)).toEqual([
      "scanStatus:PENDING",
      "scanStatus:INFECTED",
      "scanStatus:FAILED",
      "already_migrated",
      "The local document path escapes the documents root.",
    ]);
  });

  it("normalizes quarantine paths before accepting a local source", () => {
    const plan = planDocumentMigration({
      documents: [
        document({ id: "q1", storagePath: "./.quarantine/evil.pdf" }),
        document({ id: "q2", storagePath: "foo/../.quarantine/evil.pdf" }),
        document({ id: "q3", storagePath: ".QUARANTINE/evil.pdf" }),
      ],
      localRoot: documentsRoot,
    });

    expect(plan.map((entry) => entry.status)).toEqual([
      "skipped",
      "skipped",
      "skipped",
    ]);
    expect(plan.every((entry) => /quarantine/i.test(entry.reason ?? ""))).toBe(
      true,
    );
  });
});

describe("migrateDocuments", () => {
  it("is a dry run by default and writes nothing", async () => {
    await writeLocalDocument();
    const { db, update, findMany } = fakeDb([document()]);
    const { store, calls } = fakeStore();

    const summary = await migrateDocuments({
      manifestPath,
      store,
      db,
    });

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({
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
        }),
      }),
    );
    expect(summary).toMatchObject({
      dryRun: true,
      total: 1,
      planned: 1,
      migrated: 0,
      failed: 0,
    });
    expect(calls.put).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    expect(existsSync(manifestPath)).toBe(false);
  });

  it("reports missing or tampered local files during a dry run without writing", async () => {
    const missing = document({ id: "doc-missing" });
    await writeLocalDocument(
      Buffer.from("%PDF-1.4 tampered\n", "latin1"),
      "SPV/NH48/NH48-2026-0007/corr-1/doc-tampered_letter.pdf",
    );
    const tampered = document({
      id: "doc-tampered",
      storagePath: "SPV/NH48/NH48-2026-0007/corr-1/doc-tampered_letter.pdf",
    });
    const { db, update } = fakeDb([missing, tampered]);
    const { store, calls } = fakeStore();

    const summary = await migrateDocuments({
      manifestPath,
      store,
      db,
    });

    expect(summary).toMatchObject({ dryRun: true, planned: 0, failed: 2 });
    expect(summary.results.map((result) => result.reason)).toEqual([
      "local_missing",
      "local_hash_mismatch",
    ]);
    expect(calls.put).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    expect(existsSync(manifestPath)).toBe(false);
  });

  it("adopts an already matching item at the exact target path without re-uploading", async () => {
    await writeLocalDocument();
    const { db, update } = fakeDb([document()]);
    const { store, calls } = fakeStore();
    const withLookup = Object.assign(store, {
      findByStoragePath: calls.findByStoragePath,
    });
    calls.findByStoragePath.mockResolvedValue({ key: "item-existing" });
    calls.open.mockResolvedValue(streamOf(PDF_BYTES));

    const summary = await migrateDocuments({
      dryRun: false,
      manifestPath,
      store: withLookup,
      db,
    });

    expect(summary).toMatchObject({ migrated: 1, resumed: 1, failed: 0 });
    expect(calls.findByStoragePath).toHaveBeenCalledWith(TARGET_PATH);
    expect(calls.put).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledWith({
      where: { id: "doc-1" },
      data: { storageProvider: "SHAREPOINT", storageKey: "item-existing" },
    });
  });

  it("does not delete a pre-existing target item whose bytes do not match", async () => {
    await writeLocalDocument();
    const { db, update } = fakeDb([document()]);
    const { store, calls } = fakeStore();
    const withLookup = Object.assign(store, {
      findByStoragePath: calls.findByStoragePath,
    });
    calls.findByStoragePath.mockResolvedValue({ key: "item-existing" });
    calls.open.mockResolvedValue(
      streamOf(Buffer.from("%PDF-1.4 other\n", "latin1")),
    );

    const summary = await migrateDocuments({
      dryRun: false,
      manifestPath,
      store: withLookup,
      db,
    });

    expect(summary).toMatchObject({ failed: 1, migrated: 0 });
    expect(calls.put).not.toHaveBeenCalled();
    expect(calls.remove).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it("honors the limit and reports over-limit documents as skipped", async () => {
    const second = document({
      id: "doc-2",
      storagePath: "SPV/NH48/NH48-2026-0007/corr-1/doc-2_letter.pdf",
    });
    await writeLocalDocument();
    await writeLocalDocument(PDF_BYTES, second.storagePath);
    const { db, update } = fakeDb([document(), second]);
    const { store, calls } = fakeStore();

    const summary = await migrateDocuments({
      dryRun: false,
      limit: 1,
      manifestPath,
      store,
      db,
    });

    expect(summary).toMatchObject({
      total: 2,
      planned: 1,
      migrated: 1,
      skipped: 1,
    });
    expect(calls.put).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledTimes(1);
  });

  it("uploads a CLEAN local document, verifies it, and points only provider/key at the item", async () => {
    await writeLocalDocument();
    const { db, update } = fakeDb([document()]);
    const { store, calls } = fakeStore();

    const summary = await migrateDocuments({
      dryRun: false,
      manifestPath,
      store,
      db,
    });

    expect(summary).toMatchObject({ migrated: 1, failed: 0, skipped: 0 });
    expect(calls.put).toHaveBeenCalledTimes(1);
    expect(calls.put).toHaveBeenCalledWith({
      localPath: path.join(documentsRoot, LOCAL_STORAGE_PATH),
      storagePath: TARGET_PATH,
      sha256: sha256(PDF_BYTES),
    });
    expect(update).toHaveBeenCalledWith({
      where: { id: "doc-1" },
      data: { storageProvider: "SHAREPOINT", storageKey: "item-1" },
    });

    // Local originals stay authoritative and are never deleted.
    expect(
      await readFile(path.join(documentsRoot, LOCAL_STORAGE_PATH)),
    ).toEqual(PDF_BYTES);
  });

  it("leaves the database and store untouched when the local hash does not match", async () => {
    await writeLocalDocument(Buffer.from("%PDF-1.4 tampered\n", "latin1"));
    const { db, update } = fakeDb([document()]);
    const { store, calls } = fakeStore();

    const summary = await migrateDocuments({
      dryRun: false,
      manifestPath,
      store,
      db,
    });

    expect(summary).toMatchObject({ migrated: 0, failed: 1 });
    expect(calls.put).not.toHaveBeenCalled();
    expect(calls.remove).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it("rejects a non-SharePoint store instead of writing a local key as SHAREPOINT", async () => {
    await writeLocalDocument();
    const { db, update } = fakeDb([document()]);
    const { store, calls } = fakeStore();

    await expect(
      migrateDocuments({
        dryRun: false,
        manifestPath,
        store: { ...store, provider: "LOCAL" },
        db,
      }),
    ).rejects.toThrow(/SharePoint/i);

    expect(calls.put).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it("does not reuse a manifest entry whose target or hash no longer matches", async () => {
    await writeLocalDocument();
    const { db, update } = fakeDb([document()]);
    const { store, calls } = fakeStore();
    await writeManifest([
      manifestEntry({
        storagePath: `OLD-ENTITY/OLD/Claims/${MATTER_ID}/documents/old.pdf`,
      }),
    ]);

    const summary = await migrateDocuments({
      dryRun: false,
      manifestPath,
      store,
      db,
    });

    expect(summary).toMatchObject({ migrated: 1, resumed: 0 });
    expect(calls.put).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith({
      where: { id: "doc-1" },
      data: { storageProvider: "SHAREPOINT", storageKey: "item-1" },
    });
  });

  it("retains the uploaded item reference when failed-verification cleanup fails", async () => {
    await writeLocalDocument();
    const { db, update } = fakeDb([document()]);
    const { store, calls, objects } = fakeStore();
    calls.put.mockImplementation(async () => {
      objects.set("item-bad", Buffer.from("%PDF-1.4 corrupt\n", "latin1"));
      return { key: "item-bad" };
    });
    calls.remove.mockRejectedValue(new Error("cleanup unavailable"));

    await migrateDocuments({
      dryRun: false,
      manifestPath,
      store,
      db,
    });

    expect(update).not.toHaveBeenCalled();
    const manifest = await readDocumentMigrationManifest(manifestPath);
    expect(readManifestEntry(manifest)).toMatchObject({
      uploadedItemId: "item-bad",
      verifiedSha256: null,
      status: "failed",
    });
  });

  it("skips a document that is already stored in SharePoint", async () => {
    const { db, update } = fakeDb([
      document({
        storageProvider: "SHAREPOINT",
        storageKey: "item-existing",
      }),
    ]);
    const { store, calls } = fakeStore();

    const summary = await migrateDocuments({
      dryRun: false,
      manifestPath,
      store,
      db,
    });

    expect(summary).toMatchObject({ skipped: 1, migrated: 0 });
    expect(calls.put).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it("resumes an uploaded-but-unrecorded item after verifying it by hash", async () => {
    await writeLocalDocument();
    const { db, update } = fakeDb([document()]);
    const { store, calls } = fakeStore();
    calls.open.mockResolvedValue(streamOf(PDF_BYTES));
    await writeManifest([manifestEntry()]);

    const summary = await migrateDocuments({
      dryRun: false,
      manifestPath,
      store,
      db,
    });

    expect(summary).toMatchObject({ migrated: 1, resumed: 1, failed: 0 });
    expect(calls.put).not.toHaveBeenCalled();
    expect(calls.open).toHaveBeenCalledWith("item-resume");
    expect(update).toHaveBeenCalledWith({
      where: { id: "doc-1" },
      data: { storageProvider: "SHAREPOINT", storageKey: "item-resume" },
    });
  });

  it("deletes only a newly uploaded item when remote verification fails and leaves the DB unchanged", async () => {
    await writeLocalDocument();
    const { db, update } = fakeDb([document()]);
    const { store, calls, objects } = fakeStore();
    calls.put.mockImplementation(async () => {
      objects.set("item-bad", Buffer.from("%PDF-1.4 corrupt\n", "latin1"));
      return { key: "item-bad" };
    });

    const summary = await migrateDocuments({
      dryRun: false,
      manifestPath,
      store,
      db,
    });

    expect(summary).toMatchObject({ migrated: 0, failed: 1 });
    expect(calls.remove).toHaveBeenCalledWith("item-bad");
    expect(update).not.toHaveBeenCalled();
    expect(
      await readFile(path.join(documentsRoot, LOCAL_STORAGE_PATH)),
    ).toEqual(PDF_BYTES);
  });

  it("keeps the verified manifest entry when the database update fails", async () => {
    await writeLocalDocument();
    const { db, update } = fakeDb([document()]);
    update.mockRejectedValue(new Error("database unavailable"));
    const { store, calls } = fakeStore();

    const summary = await migrateDocuments({
      dryRun: false,
      manifestPath,
      store,
      db,
    });

    expect(summary).toMatchObject({ migrated: 0, failed: 1 });
    expect(calls.remove).not.toHaveBeenCalled();
    const manifest = await readDocumentMigrationManifest(manifestPath);
    expect(readManifestEntry(manifest)).toMatchObject({
      uploadedItemId: "item-1",
      verifiedSha256: sha256(PDF_BYTES),
      status: "verified",
    });
  });

  it("does not delete a previously verified item that later fails verification", async () => {
    await writeLocalDocument();
    const { db, update } = fakeDb([document()]);
    const { store, calls } = fakeStore();
    calls.open.mockResolvedValue(
      streamOf(Buffer.from("%PDF-1.4 corrupt\n", "latin1")),
    );
    await writeManifest([
      manifestEntry({
        uploadedItemId: "item-verified",
        verifiedSha256: sha256(PDF_BYTES),
        status: "verified",
      }),
    ]);

    await migrateDocuments({
      dryRun: false,
      manifestPath,
      store,
      db,
    });
    await migrateDocuments({
      dryRun: false,
      manifestPath,
      store,
      db,
    });

    expect(calls.remove).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    const manifest = await readDocumentMigrationManifest(manifestPath);
    expect(readManifestEntry(manifest)).toMatchObject({
      uploadedItemId: "item-verified",
      verifiedSha256: sha256(PDF_BYTES),
      status: "failed",
    });
  });

  it("removes an unverified interrupted upload when the remote item cannot be read", async () => {
    await writeLocalDocument();
    const { db, update } = fakeDb([document()]);
    const { store, calls } = fakeStore();
    calls.open.mockRejectedValue(new Error("The Graph item is unavailable."));
    await writeManifest([manifestEntry()]);

    const summary = await migrateDocuments({
      dryRun: false,
      manifestPath,
      store,
      db,
    });

    expect(summary).toMatchObject({ migrated: 0, failed: 1 });
    expect(calls.put).not.toHaveBeenCalled();
    expect(calls.remove).toHaveBeenCalledWith("item-resume");
    expect(update).not.toHaveBeenCalled();
  });

  it("leaves the DB unchanged when the target already exists in Graph", async () => {
    await writeLocalDocument();
    const { db, update } = fakeDb([document()]);
    const { store, calls } = fakeStore();
    calls.put.mockRejectedValue(new Error("The target already exists."));

    const summary = await migrateDocuments({
      dryRun: false,
      manifestPath,
      store,
      db,
    });

    expect(summary).toMatchObject({ migrated: 0, failed: 1 });
    expect(calls.remove).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it("writes a manifest with the required fields and no URL, credential or local path", async () => {
    await writeLocalDocument();
    const { db } = fakeDb([document()]);
    const { store } = fakeStore();

    await migrateDocuments({
      dryRun: false,
      manifestPath,
      store,
      db,
    });

    const raw = await readFile(manifestPath, "utf8");
    expect(raw).not.toMatch(
      /https?:|graph\.microsoft|client[_-]?secret|token/i,
    );
    expect(raw).not.toContain(documentsRoot);

    const manifest = await readDocumentMigrationManifest(manifestPath);
    const entry = readManifestEntry(manifest);
    expect(entry).toBeDefined();
    expect(Object.keys(entry!).sort()).toEqual([
      "at",
      "documentId",
      "expectedSha256",
      "status",
      "storagePath",
      "uploadedItemId",
      "verifiedSha256",
    ]);
    expect(entry).toMatchObject({
      documentId: "doc-1",
      storagePath: TARGET_PATH,
      expectedSha256: sha256(PDF_BYTES),
      uploadedItemId: "item-1",
      verifiedSha256: sha256(PDF_BYTES),
      status: "migrated",
    });
  });
});

describe("revertDocumentsToLocal", () => {
  it("verifies the local hash before switching a migrated document back to LOCAL", async () => {
    await writeLocalDocument();
    const migrated = document({
      storageProvider: "SHAREPOINT",
      storageKey: "item-1",
    });
    const { db, update } = fakeDb([migrated]);
    await writeManifest([
      manifestEntry({
        uploadedItemId: "item-1",
        verifiedSha256: sha256(PDF_BYTES),
        status: "migrated",
      }),
    ]);

    const summary = await revertDocumentsToLocal({
      dryRun: false,
      manifestPath,
      db,
    });

    expect(summary).toMatchObject({ reverted: 1, skipped: 0, failed: 0 });
    expect(update).toHaveBeenCalledWith({
      where: { id: "doc-1" },
      data: { storageProvider: "LOCAL", storageKey: null },
    });
    expect(
      await readFile(path.join(documentsRoot, LOCAL_STORAGE_PATH)),
    ).toEqual(PDF_BYTES);
  });

  it("does not switch provider when the local original hash changed", async () => {
    await writeLocalDocument(Buffer.from("%PDF-1.4 modified\n", "latin1"));
    const migrated = document({
      storageProvider: "SHAREPOINT",
      storageKey: "item-1",
    });
    const { db, update } = fakeDb([migrated]);
    await writeManifest([
      manifestEntry({
        uploadedItemId: "item-1",
        verifiedSha256: sha256(PDF_BYTES),
        status: "migrated",
      }),
    ]);

    const summary = await revertDocumentsToLocal({
      dryRun: false,
      manifestPath,
      db,
    });

    expect(summary).toMatchObject({ reverted: 0, failed: 1 });
    expect(update).not.toHaveBeenCalled();
  });

  it("is a dry run by default", async () => {
    await writeLocalDocument();
    const migrated = document({
      storageProvider: "SHAREPOINT",
      storageKey: "item-1",
    });
    const { db, update } = fakeDb([migrated]);
    await writeManifest([
      manifestEntry({
        uploadedItemId: "item-1",
        verifiedSha256: sha256(PDF_BYTES),
        status: "migrated",
      }),
    ]);

    const summary = await revertDocumentsToLocal({ manifestPath, db });

    expect(summary).toMatchObject({
      dryRun: true,
      reverted: 0,
      wouldRevert: 1,
    });
    expect(update).not.toHaveBeenCalled();
    expect(
      await stat(path.join(documentsRoot, LOCAL_STORAGE_PATH)),
    ).toBeTruthy();
  });
});
