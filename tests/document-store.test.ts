import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ findUnique: vi.fn() }));

vi.mock("@/lib/db", () => ({
  db: { document: { findUnique: mocks.findUnique } },
}));

import {
  getDocumentsRoot,
  getQuarantineRoot,
  isInside,
  localDocumentStore,
  resolveQuarantinePath,
} from "@/lib/documents/local-store";
import {
  getConfiguredStorageProvider,
  getDocumentStore,
} from "@/lib/documents/store";
import { streamDocument } from "@/lib/storage";

const PDF_BYTES = Buffer.from(
  "%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n",
  "latin1",
);
const STORAGE_PATH = "SPV/NH48/NH48-2026-0007/corr-1/doc-1_letter.pdf";

let root: string;
let documentsRoot: string;
let quarantineRoot: string;

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

async function readStream(stream: ReadableStream<Uint8Array>): Promise<Buffer> {
  const chunks: Buffer[] = [];
  const reader = stream.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks);
}

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "letters-document-store-"));
  documentsRoot = path.join(root, "documents");
  quarantineRoot = path.join(root, "quarantine");
  await mkdir(documentsRoot, { recursive: true });

  vi.stubEnv("DOCUMENTS_ROOT", documentsRoot);
  vi.stubEnv("QUARANTINE_ROOT", quarantineRoot);
  vi.clearAllMocks();
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

describe("local document store", () => {
  it("stores, opens, stats and removes a document by key", async () => {
    const source = path.join(root, "source.pdf");
    await writeFile(source, PDF_BYTES);

    const result = await localDocumentStore.put({
      localPath: source,
      storagePath: STORAGE_PATH,
      sha256: sha256(PDF_BYTES),
    });

    expect(result).toEqual({ key: STORAGE_PATH });
    expect(await readFile(path.join(documentsRoot, STORAGE_PATH))).toEqual(
      PDF_BYTES,
    );
    expect(await localDocumentStore.stat(STORAGE_PATH)).toEqual({
      sizeBytes: PDF_BYTES.length,
    });
    expect(
      await readStream(await localDocumentStore.open(STORAGE_PATH)),
    ).toEqual(PDF_BYTES);

    await localDocumentStore.remove(STORAGE_PATH);
    expect(await localDocumentStore.stat(STORAGE_PATH)).toBeNull();
    expect(existsSync(path.join(documentsRoot, STORAGE_PATH))).toBe(false);
  });

  it("refuses to overwrite an existing key", async () => {
    const source = path.join(root, "source.pdf");
    await writeFile(source, PDF_BYTES);
    const input = {
      localPath: source,
      storagePath: STORAGE_PATH,
      sha256: sha256(PDF_BYTES),
    };

    await localDocumentStore.put(input);

    await expect(localDocumentStore.put(input)).rejects.toThrow(
      /already exists|EEXIST/i,
    );
  });

  it("rejects a hash mismatch and leaves no document behind", async () => {
    const source = path.join(root, "source.pdf");
    await writeFile(source, PDF_BYTES);

    await expect(
      localDocumentStore.put({
        localPath: source,
        storagePath: STORAGE_PATH,
        sha256: sha256(Buffer.from("different bytes")),
      }),
    ).rejects.toThrow(/hash|verification/i);
    expect(existsSync(path.join(documentsRoot, STORAGE_PATH))).toBe(false);
  });

  it("rejects traversal and quarantine keys", async () => {
    const source = path.join(root, "source.pdf");
    await writeFile(source, PDF_BYTES);
    const sha = sha256(PDF_BYTES);

    await expect(
      localDocumentStore.put({
        localPath: source,
        storagePath: "../escape.pdf",
        sha256: sha,
      }),
    ).rejects.toThrow(/escapes the documents root/i);
    await expect(
      localDocumentStore.put({
        localPath: source,
        storagePath: ".quarantine/SPV/escape.pdf",
        sha256: sha,
      }),
    ).rejects.toThrow(/quarantine/i);
    await expect(localDocumentStore.open("../escape.pdf")).rejects.toThrow(
      /escapes the documents root/i,
    );
    await expect(
      localDocumentStore.open("SPV/../.quarantine/legacy.pdf"),
    ).rejects.toThrow(/quarantine/i);
  });

  it("reports health from the documents-root sentinel", async () => {
    expect(await localDocumentStore.healthy()).toBe(false);
    await writeFile(path.join(documentsRoot, ".healthcheck"), "");
    expect(await localDocumentStore.healthy()).toBe(true);
  });

  it("identifies itself as the local provider and selects Graph only when configured", () => {
    expect(localDocumentStore.provider).toBe("LOCAL");
    expect(getDocumentStore("LOCAL")).toBe(localDocumentStore);
    expect(getDocumentStore("SHAREPOINT").provider).toBe("SHAREPOINT");
    expect(getConfiguredStorageProvider({})).toBe("LOCAL");
    expect(
      getConfiguredStorageProvider({ GRAPH_SITE_ID: "configured-site" }),
    ).toBe("SHAREPOINT");
    expect(getConfiguredStorageProvider({ GRAPH_TENANT_ID: "  " })).toBe(
      "LOCAL",
    );
  });
});

describe("quarantine", () => {
  it("lives outside the documents root by default", () => {
    vi.stubEnv("QUARANTINE_ROOT", "");

    expect(path.resolve(getQuarantineRoot())).toBe(
      path.resolve("./storage/quarantine"),
    );
    expect(isInside(getDocumentsRoot(), getQuarantineRoot())).toBe(false);
  });

  it("refuses overlapping quarantine and documents roots", () => {
    vi.stubEnv("QUARANTINE_ROOT", path.join(documentsRoot, ".quarantine"));
    expect(() => getQuarantineRoot()).toThrow(/outside the documents root/i);

    vi.stubEnv("QUARANTINE_ROOT", root);
    expect(() => getQuarantineRoot()).toThrow(/outside the documents root/i);
  });

  it("resolves only paths inside the configured quarantine root", () => {
    expect(resolveQuarantinePath(".quarantine/SPV/NH48/corr/doc-1.pdf")).toBe(
      path.join(quarantineRoot, "SPV/NH48/corr/doc-1.pdf"),
    );
    expect(() => resolveQuarantinePath("SPV/NH48/corr/doc-1.pdf")).toThrow(
      /quarantine/i,
    );
    expect(() => resolveQuarantinePath(".quarantine/../../escape.pdf")).toThrow(
      /escapes the quarantine folder/i,
    );
  });
});

describe("streamDocument provider selection", () => {
  it("streams a legacy LOCAL row by its storagePath", async () => {
    const source = path.join(root, "source.pdf");
    await writeFile(source, PDF_BYTES);
    await localDocumentStore.put({
      localPath: source,
      storagePath: STORAGE_PATH,
      sha256: sha256(PDF_BYTES),
    });
    mocks.findUnique.mockResolvedValue({
      storageProvider: "LOCAL",
      storageKey: null,
      storagePath: STORAGE_PATH,
      originalName: "letter.pdf",
      mimeType: "application/pdf",
    });

    const streamed = await streamDocument("document-1");

    expect(streamed?.mimeType).toBe("application/pdf");
    expect(streamed?.sizeBytes).toBe(PDF_BYTES.length);
    expect(await readStream(streamed!.stream)).toEqual(PDF_BYTES);
  });

  it("uses storagePath for LOCAL even when a storageKey is present", async () => {
    const source = path.join(root, "source.pdf");
    await writeFile(source, PDF_BYTES);
    await localDocumentStore.put({
      localPath: source,
      storagePath: STORAGE_PATH,
      sha256: sha256(PDF_BYTES),
    });
    mocks.findUnique.mockResolvedValue({
      storageProvider: "LOCAL",
      storageKey: "different-key",
      storagePath: STORAGE_PATH,
      originalName: "letter.pdf",
      mimeType: "application/pdf",
    });

    const streamed = await streamDocument("document-1");

    expect(await readStream(streamed!.stream)).toEqual(PDF_BYTES);
  });

  it("hides missing, quarantined, traversal, and unconfigured provider rows", async () => {
    mocks.findUnique.mockResolvedValueOnce({
      storageProvider: "LOCAL",
      storageKey: null,
      storagePath: STORAGE_PATH,
      originalName: "missing.pdf",
      mimeType: "application/pdf",
    });
    await expect(streamDocument("document-1")).resolves.toBeNull();

    mocks.findUnique.mockResolvedValueOnce({
      storageProvider: "LOCAL",
      storageKey: null,
      storagePath: ".quarantine/SPV/virus.pdf",
      originalName: "virus.pdf",
      mimeType: "application/pdf",
    });
    await expect(streamDocument("document-1")).resolves.toBeNull();

    mocks.findUnique.mockResolvedValueOnce({
      storageProvider: "LOCAL",
      storageKey: null,
      storagePath: "../escape.pdf",
      originalName: "escape.pdf",
      mimeType: "application/pdf",
    });
    await expect(streamDocument("document-1")).resolves.toBeNull();

    mocks.findUnique.mockResolvedValueOnce({
      storageProvider: "SHAREPOINT",
      storageKey: "remote-item-1",
      storagePath: "SPV/NH48/remote.pdf",
      originalName: "remote.pdf",
      mimeType: "application/pdf",
    });
    await expect(streamDocument("document-1")).resolves.toBeNull();

    mocks.findUnique.mockResolvedValueOnce({
      storageProvider: "SHAREPOINT",
      storageKey: null,
      storagePath: "SPV/NH48/remote.pdf",
      originalName: "remote.pdf",
      mimeType: "application/pdf",
    });
    await expect(streamDocument("document-1")).resolves.toBeNull();
  });
});
