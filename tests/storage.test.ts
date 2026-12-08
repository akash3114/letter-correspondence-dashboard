import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  can: vi.fn(),
  findFirst: vi.fn(),
  findUnique: vi.fn(),
  transaction: vi.fn(),
  logAudit: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ getCurrentUser: mocks.getCurrentUser }));
vi.mock("@/lib/authz", () => ({ can: mocks.can, scopeWhere: () => ({}) }));
vi.mock("@/lib/matters", () => ({
  // Local copy so the download-route test does not depend on unrelated
  // register code while lib/matters.ts is being edited concurrently.
  isUuid: (value: string) =>
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      value,
    ),
}));
vi.mock("@/lib/db", () => ({
  db: {
    document: { findFirst: mocks.findFirst, findUnique: mocks.findUnique },
    $transaction: mocks.transaction,
  },
}));
vi.mock("@/lib/audit", () => ({ logAudit: mocks.logAudit }));

import { GET } from "@/app/api/documents/[id]/download/route";
import { EICAR_TEST_STRING } from "@/lib/clamav";
import { sharepointDocumentStore } from "@/lib/documents/sharepoint-store";
import {
  discardStoredUpload,
  discardUpload,
  isDocumentStoreAvailable,
  isUploadScanningAvailable,
  saveUpload,
  streamDocument,
  type UploadMeta,
} from "@/lib/storage";
import { sanitizePathSegment } from "@/lib/storage-paths";
import { buildUploadStoragePath } from "@/lib/uploads/staging";
import { createUploadPolicy } from "@/lib/uploads/policy";
import {
  ALLOWED_FILE_EXTENSIONS,
  MAX_FILE_BYTES,
  detectMimeType,
  getFileExtension,
  validateUploadFiles,
} from "@/lib/validation/files";

const DOCUMENT_ID = "123e4567-e89b-42d3-a456-426614174000";
const MATTER_ID = "123e4567-e89b-42d3-a456-426614174000";
const META: UploadMeta = {
  entityCode: "NHIT-EASTERN",
  projectCode: "NH48",
  matterNumber: "NH48-2026-0007",
  matterId: MATTER_ID,
  correspondenceId: "corr-1",
  documentId: "doc-1",
};
const PDF_BYTES = Buffer.from(
  "%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n",
  "latin1",
);
const OLE2 = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const UPLOAD_POLICY = createUploadPolicy({
  maxFileSizeBytes: MAX_FILE_BYTES,
  allowedFileExtensions: [...ALLOWED_FILE_EXTENSIONS],
  futureDatePolicy: "warn",
});

describe("upload storage path selection", () => {
  it("derives the SharePoint path from entity, project and matter, not a client path", () => {
    expect(buildUploadStoragePath(META, "letter.pdf", "SHAREPOINT")).toBe(
      `NHIT-EASTERN/NH48/Claims/${MATTER_ID}/documents/doc-1_letter.pdf`,
    );
    expect(buildUploadStoragePath(META, "letter.pdf", "LOCAL")).toBe(
      "NHIT-EASTERN/NH48/NH48-2026-0007/corr-1/doc-1_letter.pdf",
    );
  });

  it("refuses an unsafe project value instead of falling back to a local path", () => {
    expect(() =>
      buildUploadStoragePath(
        { ...META, projectCode: "NH/48" },
        "letter.pdf",
        "SHAREPOINT",
      ),
    ).toThrow(/project/i);
  });
});

function pdfFile(name = "letter.pdf", bytes = PDF_BYTES): File {
  return new File([bytes], name, { type: "application/pdf" });
}

function fakeZip(entry: string): Buffer {
  return Buffer.concat([
    Buffer.from("PK\x03\x04", "latin1"),
    Buffer.from(entry, "latin1"),
    Buffer.from("content", "latin1"),
    Buffer.from("PK\x01\x02", "latin1"),
    Buffer.from(entry, "latin1"),
  ]);
}

let root: string;
let documentsRoot: string;
let stagingRoot: string;
let quarantineRoot: string;

function storedFilePath(storagePath: string): string {
  return storagePath.startsWith(".quarantine/")
    ? path.join(quarantineRoot, storagePath.slice(".quarantine/".length))
    : path.join(documentsRoot, storagePath);
}

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "letters-storage-"));
  documentsRoot = path.join(root, "documents");
  stagingRoot = path.join(root, "staging");
  quarantineRoot = path.join(root, "quarantine");
  await mkdir(documentsRoot, { recursive: true });
  await mkdir(stagingRoot, { recursive: true });
  await writeFile(path.join(documentsRoot, ".healthcheck"), "");

  vi.stubEnv("DOCUMENTS_ROOT", documentsRoot);
  vi.stubEnv("STAGING_ROOT", stagingRoot);
  vi.stubEnv("QUARANTINE_ROOT", quarantineRoot);
  vi.stubEnv("CLAMAV_HOST", "");
  vi.clearAllMocks();
  mocks.getCurrentUser.mockResolvedValue({
    id: "user-1",
    mustChangePassword: false,
  });
  mocks.can.mockReturnValue(true);
  mocks.transaction.mockImplementation(
    async (fn: (tx: unknown) => Promise<unknown>) => fn({}),
  );
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

describe("path sanitization", () => {
  it("removes traversal and separators from path segments", () => {
    expect(sanitizePathSegment("../../etc/passwd")).toBe("etc_passwd");
    expect(sanitizePathSegment("...")).toBe("file");
    expect(sanitizePathSegment("a/b\\c")).toBe("a_b_c");
    expect(sanitizePathSegment("x".repeat(400))).toHaveLength(150);
  });

  it("keeps uploads inside the documents root even with hostile metadata", async () => {
    const saved = await saveUpload(
      pdfFile(),
      {
        ...META,
        entityCode: "../../escape",
        projectCode: "proj/../other",
      },
      UPLOAD_POLICY,
    );

    expect(saved.storagePath).not.toContain("..");
    expect(existsSync(path.join(documentsRoot, saved.storagePath))).toBe(true);
    expect(existsSync(path.join(root, "escape"))).toBe(false);
  });

  it("rejects absolute/escaping paths in discardUpload", async () => {
    await expect(discardUpload("../../outside.txt")).rejects.toThrow(
      /escapes the documents root/i,
    );
  });
});

describe("file validation", () => {
  it("validates the extension allowlist and list limits", () => {
    expect(getFileExtension("Letter.PDF")).toBe(".pdf");
    expect(
      validateUploadFiles([{ name: "a.pdf", size: 10 }], UPLOAD_POLICY),
    ).toBeUndefined();
    expect(
      validateUploadFiles([{ name: "a.exe", size: 10 }], UPLOAD_POLICY),
    ).toMatch(/not an allowed file type/);
    expect(
      validateUploadFiles(
        [{ name: "a.pdf", size: MAX_FILE_BYTES + 1 }],
        UPLOAD_POLICY,
      ),
    ).toMatch(/larger than/);
  });

  it("matches magic bytes to the extension", () => {
    expect(
      detectMimeType(
        "a.pdf",
        PDF_BYTES,
        Buffer.alloc(0),
        ALLOWED_FILE_EXTENSIONS,
      ),
    ).toBe("application/pdf");
    expect(
      detectMimeType(
        "a.png",
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        Buffer.alloc(0),
        ALLOWED_FILE_EXTENSIONS,
      ),
    ).toBe("image/png");
    expect(
      detectMimeType(
        "a.jpeg",
        Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
        Buffer.alloc(0),
        ALLOWED_FILE_EXTENSIONS,
      ),
    ).toBe("image/jpeg");
    expect(
      detectMimeType(
        "a.docx",
        fakeZip("word/document.xml"),
        Buffer.alloc(0),
        ALLOWED_FILE_EXTENSIONS,
      ),
    ).toMatch(/wordprocessingml/);
    expect(
      detectMimeType(
        "a.xlsx",
        fakeZip("xl/workbook.xml"),
        Buffer.alloc(0),
        ALLOWED_FILE_EXTENSIONS,
      ),
    ).toMatch(/spreadsheetml/);
    expect(
      detectMimeType("a.doc", OLE2, Buffer.alloc(0), ALLOWED_FILE_EXTENSIONS),
    ).toBe("application/msword");
    expect(
      detectMimeType("a.xls", OLE2, Buffer.alloc(0), ALLOWED_FILE_EXTENSIONS),
    ).toBe("application/vnd.ms-excel");
    expect(
      detectMimeType("a.msg", OLE2, Buffer.alloc(0), ALLOWED_FILE_EXTENSIONS),
    ).toBe("application/vnd.ms-outlook");
    expect(
      detectMimeType(
        "a.eml",
        Buffer.from("From: a@example.com\r\nSubject: Hi\r\n\r\nBody"),
        Buffer.alloc(0),
        ALLOWED_FILE_EXTENSIONS,
      ),
    ).toBe("message/rfc822");
  });

  it("rejects mismatched or missing magic bytes", () => {
    expect(() =>
      detectMimeType(
        "a.pdf",
        Buffer.from("hello"),
        Buffer.alloc(0),
        ALLOWED_FILE_EXTENSIONS,
      ),
    ).toThrow(/does not match/i);
    expect(() =>
      detectMimeType(
        "a.docx",
        fakeZip("word/notes.xml"),
        Buffer.alloc(0),
        ALLOWED_FILE_EXTENSIONS,
      ),
    ).toThrow(/does not match/i);
    expect(() =>
      detectMimeType(
        "a.png",
        PDF_BYTES,
        Buffer.alloc(0),
        ALLOWED_FILE_EXTENSIONS,
      ),
    ).toThrow(/does not match/i);
    expect(() =>
      detectMimeType(
        "a.txt",
        PDF_BYTES,
        Buffer.alloc(0),
        ALLOWED_FILE_EXTENSIONS,
      ),
    ).toThrow(/not an allowed/i);
    expect(() =>
      detectMimeType(
        "a.eml",
        Buffer.concat([OLE2, Buffer.from("From: x")]),
        Buffer.alloc(0),
        ALLOWED_FILE_EXTENSIONS,
      ),
    ).toThrow(/does not match/i);
  });

  it("rejects a disallowed extension before reading the upload body", async () => {
    await expect(
      saveUpload(new File([PDF_BYTES], "script.exe"), META, UPLOAD_POLICY),
    ).rejects.toThrow(/not an allowed file type/);
  });

  it("enforces the size limit while streaming, even with a spoofed size", async () => {
    const oversized = {
      name: "big.pdf",
      size: 1,
      type: "application/pdf",
      stream: () =>
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(PDF_BYTES);
            controller.enqueue(Buffer.alloc(MAX_FILE_BYTES + 1, 0x41));
            controller.close();
          },
        }),
    } as unknown as File;

    await expect(saveUpload(oversized, META, UPLOAD_POLICY)).rejects.toThrow(
      /larger than/,
    );
    expect(await readdir(stagingRoot)).toEqual([]);
  });
});

describe("saveUpload pipeline", () => {
  it("stages, scans and atomically stores a clean file", async () => {
    const saved = await saveUpload(pdfFile(), META, UPLOAD_POLICY);

    expect(saved).toMatchObject({
      storagePath: "NHIT-EASTERN/NH48/NH48-2026-0007/corr-1/doc-1_letter.pdf",
      storageProvider: "LOCAL",
      storageKey: "NHIT-EASTERN/NH48/NH48-2026-0007/corr-1/doc-1_letter.pdf",
      originalName: "letter.pdf",
      sizeBytes: BigInt(PDF_BYTES.length),
      mimeType: "application/pdf",
      sha256: createHash("sha256").update(PDF_BYTES).digest("hex"),
      scanStatus: "CLEAN",
      scanMode: "local-signature",
    });
    expect(await readFile(storedFilePath(saved.storagePath))).toEqual(
      PDF_BYTES,
    );
    expect(await readdir(stagingRoot)).toEqual([]);
  });

  it("quarantines an infected file and never writes the final path", async () => {
    const infected = Buffer.concat([
      PDF_BYTES,
      Buffer.from(EICAR_TEST_STRING, "latin1"),
    ]);
    const saved = await saveUpload(
      pdfFile("virus.pdf", infected),
      META,
      UPLOAD_POLICY,
    );

    expect(saved.scanStatus).toBe("INFECTED");
    expect(saved.storageProvider).toBe("LOCAL");
    expect(saved.storageKey).toBeUndefined();
    expect(saved.storagePath).toMatch(/^\.quarantine\//);
    expect(await readFile(storedFilePath(saved.storagePath))).toEqual(infected);
    expect(existsSync(path.join(documentsRoot, "NHIT-EASTERN"))).toBe(false);
    expect(existsSync(path.join(documentsRoot, ".quarantine"))).toBe(false);
    expect(await readdir(stagingRoot)).toEqual([]);
  });

  it("never overwrites an existing document (FR-037)", async () => {
    const first = await saveUpload(pdfFile(), META, UPLOAD_POLICY);
    const replacement = Buffer.from("%PDF-1.7\nreplacement\n%%EOF\n", "latin1");

    await expect(
      saveUpload(pdfFile("letter.pdf", replacement), META, UPLOAD_POLICY),
    ).rejects.toThrow(/already exists|EEXIST/i);
    expect(await readFile(path.join(documentsRoot, first.storagePath))).toEqual(
      PDF_BYTES,
    );
  });

  it("discards stored files safely", async () => {
    const saved = await saveUpload(pdfFile(), META, UPLOAD_POLICY);
    await discardUpload(saved.storagePath);

    expect(existsSync(path.join(documentsRoot, saved.storagePath))).toBe(false);
  });

  it("rolls back a SharePoint upload by item id, never by a path", async () => {
    const remove = vi
      .spyOn(sharepointDocumentStore, "remove")
      .mockResolvedValue(undefined);
    try {
      await discardStoredUpload({
        storagePath: "NHIT-EASTERN/NH48/Claims/matter-1/documents/letter.pdf",
        storageProvider: "SHAREPOINT",
        storageKey: "item-1",
      });
      expect(remove).toHaveBeenCalledWith("item-1");
    } finally {
      remove.mockRestore();
    }
  });

  it("removes staging and final artifacts when content validation fails", async () => {
    await expect(
      saveUpload(
        pdfFile("fake.pdf", Buffer.from("this is not a pdf", "latin1")),
        META,
        UPLOAD_POLICY,
      ),
    ).rejects.toThrow(/does not match/i);

    expect(await readdir(stagingRoot)).toEqual([]);
    expect(existsSync(path.join(documentsRoot, "NHIT-EASTERN"))).toBe(false);
  });
});

describe("availability and streaming", () => {
  it("reports store availability from the sentinel and blocks uploads without it", async () => {
    expect(isDocumentStoreAvailable()).toBe(true);
    expect(isUploadScanningAvailable()).toBe(true);

    await rm(path.join(documentsRoot, ".healthcheck"));
    expect(isDocumentStoreAvailable()).toBe(false);
    await expect(saveUpload(pdfFile(), META, UPLOAD_POLICY)).rejects.toThrow(
      /temporarily unavailable/i,
    );
  });

  it("fails closed in production when CLAMAV_HOST is absent", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("CLAMAV_HOST", "");

    expect(isUploadScanningAvailable()).toBe(false);
    await expect(saveUpload(pdfFile(), META, UPLOAD_POLICY)).rejects.toThrow(
      /scanning is unavailable|malware scanning/i,
    );
  });

  it("does not require a local documents root when SharePoint is selected", () => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("CLAMAV_HOST", "");
    vi.stubEnv("DOCUMENTS_ROOT", path.join(root, "missing-documents"));
    vi.stubEnv("GRAPH_SITE_ID", "configured-site");

    expect(isUploadScanningAvailable()).toBe(true);
  });

  it("streams only documents inside the root", async () => {
    const saved = await saveUpload(pdfFile(), META, UPLOAD_POLICY);
    mocks.findUnique.mockResolvedValue({
      storageProvider: "LOCAL",
      storageKey: saved.storageKey,
      storagePath: saved.storagePath,
      originalName: "letter.pdf",
      mimeType: "application/pdf",
    });

    const streamed = await streamDocument(DOCUMENT_ID);
    expect(streamed).not.toBeNull();
    expect(streamed?.sizeBytes).toBe(PDF_BYTES.length);
    const chunks: Buffer[] = [];
    const reader = streamed!.stream.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(Buffer.from(value));
      }
    } finally {
      reader.releaseLock();
    }
    expect(Buffer.concat(chunks)).toEqual(PDF_BYTES);

    mocks.findUnique.mockResolvedValue({
      storageProvider: "LOCAL",
      storageKey: null,
      storagePath: "../secret.txt",
      originalName: "secret.txt",
      mimeType: "text/plain",
    });
    await expect(streamDocument(DOCUMENT_ID)).resolves.toBeNull();

    const infected = await saveUpload(
      pdfFile(
        "virus.pdf",
        Buffer.concat([PDF_BYTES, Buffer.from(EICAR_TEST_STRING)]),
      ),
      META,
      UPLOAD_POLICY,
    );
    mocks.findUnique.mockResolvedValue({
      storageProvider: "LOCAL",
      storageKey: infected.storageKey,
      storagePath: infected.storagePath,
      originalName: "virus.pdf",
      mimeType: "application/pdf",
    });
    await expect(streamDocument(DOCUMENT_ID)).resolves.toBeNull();
  });
});

describe("download route", () => {
  const cleanRecord = () => ({
    correspondence: {
      matter: {
        id: "matter-1",
        entityId: "entity-1",
        projectId: "project-1",
        claimTypeId: "claim-1",
      },
    },
  });

  it("returns 503 without auditing when the store is unavailable", async () => {
    mocks.findFirst.mockResolvedValue(cleanRecord());
    await rm(path.join(documentsRoot, ".healthcheck"));

    const response = await GET(new Request("http://localhost"), {
      params: Promise.resolve({ id: DOCUMENT_ID }),
    });

    expect(response.status).toBe(503);
    expect(await response.text()).toMatch(/temporarily unavailable/i);
    expect(mocks.logAudit).not.toHaveBeenCalled();
  });

  it("streams a clean file with download headers and an audit event", async () => {
    const saved = await saveUpload(pdfFile(), META, UPLOAD_POLICY);
    mocks.findFirst.mockResolvedValue(cleanRecord());
    mocks.findUnique.mockResolvedValue({
      storageProvider: "LOCAL",
      storageKey: saved.storageKey,
      storagePath: saved.storagePath,
      originalName: "letter.pdf",
      mimeType: "application/pdf",
    });

    const response = await GET(new Request("http://localhost"), {
      params: Promise.resolve({ id: DOCUMENT_ID }),
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(response.headers.get("Content-Disposition")).toContain(
      "attachment; filename*=UTF-8''letter.pdf",
    );
    expect(response.headers.get("Content-Length")).toBe(
      String(PDF_BYTES.length),
    );
    expect(response.headers.get("Content-Type")).toBe("application/pdf");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(Buffer.from(await response.arrayBuffer())).toEqual(PDF_BYTES);
    expect(mocks.logAudit).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        userId: "user-1",
        action: "document.download",
        entityType: "Document",
        entityId: DOCUMENT_ID,
        meta: { matterId: "matter-1", fileName: "letter.pdf" },
      }),
    );
    expect(mocks.transaction).toHaveBeenCalledOnce();
  });

  it("hides out-of-scope documents and missing files as 404", async () => {
    mocks.findFirst.mockResolvedValue(cleanRecord());
    mocks.can.mockReturnValue(false);
    const forbidden = await GET(new Request("http://localhost"), {
      params: Promise.resolve({ id: DOCUMENT_ID }),
    });
    expect(forbidden.status).toBe(404);
    expect(mocks.logAudit).not.toHaveBeenCalled();

    mocks.can.mockReturnValue(true);
    mocks.findUnique.mockResolvedValue(null);
    const missing = await GET(new Request("http://localhost"), {
      params: Promise.resolve({ id: DOCUMENT_ID }),
    });
    expect(missing.status).toBe(404);
    expect(mocks.logAudit).not.toHaveBeenCalled();
  });
});
