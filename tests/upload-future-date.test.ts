import { Buffer } from "node:buffer";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ID = {
  matter: "11111111-1111-4111-8111-111111111111",
  project: "22222222-2222-4222-8222-222222222222",
  entity: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  claimType: "33333333-3333-4333-8333-333333333333",
  partyA: "44444444-4444-4444-8444-444444444444",
  partyB: "55555555-5555-4555-8555-555555555555",
  letterType: "66666666-6666-4666-8666-666666666666",
  status: "77777777-7777-4777-8777-777777777777",
  correspondence: "88888888-8888-4888-8888-888888888888",
  otherCorrespondence: "99999999-9999-4999-8999-999999999999",
};

const mocks = vi.hoisted(() => ({
  can: vi.fn(),
  canAny: vi.fn(),
  scopeWhere: vi.fn(),
  projectScopeWhere: vi.fn(),
  logAudit: vi.fn(),
  resolveMatterAssignments: vi.fn(),
  commitStagedUpload: vi.fn(),
  discardUpload: vi.fn(),
  matterFindMany: vi.fn(),
  matterFindFirst: vi.fn(),
  matterCreate: vi.fn(),
  matterUpdate: vi.fn(),
  projectFindFirst: vi.fn(),
  statusFindFirst: vi.fn(),
  documentTypeFindMany: vi.fn(),
  documentTypeFindFirst: vi.fn(),
  correspondenceCreate: vi.fn(),
  correspondenceCreateMany: vi.fn(),
  correspondenceFindFirstOrThrow: vi.fn(),
  documentCreate: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: {
    matter: {
      create: mocks.matterCreate,
      update: mocks.matterUpdate,
      findMany: mocks.matterFindMany,
      findFirst: mocks.matterFindFirst,
    },
    project: { findFirst: mocks.projectFindFirst },
    status: { findFirst: mocks.statusFindFirst },
    documentType: {
      findMany: mocks.documentTypeFindMany,
      findFirst: mocks.documentTypeFindFirst,
    },
    correspondence: {
      create: mocks.correspondenceCreate,
      createMany: mocks.correspondenceCreateMany,
      findFirstOrThrow: mocks.correspondenceFindFirstOrThrow,
    },
    document: { create: mocks.documentCreate },
    $transaction: mocks.transaction,
  },
}));
vi.mock("@/lib/audit", () => ({ logAudit: mocks.logAudit }));
vi.mock("@/lib/authz", () => ({
  can: mocks.can,
  canAny: mocks.canAny,
  scopeWhere: mocks.scopeWhere,
  projectScopeWhere: mocks.projectScopeWhere,
}));
vi.mock("@/lib/matter-assignments", () => ({
  resolveMatterAssignments: mocks.resolveMatterAssignments,
}));
vi.mock("@/lib/storage", () => ({
  discardUpload: mocks.discardUpload,
  discardStoredUpload: mocks.discardUpload,
}));
vi.mock("@/lib/uploads/staging", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/uploads/staging")>();
  return { ...actual, commitStagedUpload: mocks.commitStagedUpload };
});

import { addLetterFromUpload } from "@/lib/claims/add-letter";
import { createClaimFromUpload } from "@/lib/claims/create-claim";
import {
  parseClaimUpload,
  parseLetterUpload,
  type ParsedClaimUpload,
} from "@/lib/claims/upload";
import type { CurrentUser } from "@/lib/auth";

const BOUNDARY = "----task7FutureDateBoundary";
const POLICY = {
  maxFileSizeBytes: 1024,
  maxFilesPerLetter: 10,
  maxTotalBytes: 10_240,
  allowedExtensions: [".pdf"],
  futureDatePolicy: "warn" as const,
};

type Part =
  | { type: "field"; name: string; value: string }
  | { type: "file"; name: string; filename: string; data: Buffer };

function multipartBody(parts: readonly Part[]): Buffer {
  const chunks: Buffer[] = [];
  for (const part of parts) {
    chunks.push(Buffer.from(`--${BOUNDARY}\r\n`, "latin1"));
    const disposition =
      part.type === "file"
        ? `Content-Disposition: form-data; name="${part.name}"; filename="${part.filename}"\r\n`
        : `Content-Disposition: form-data; name="${part.name}"\r\n`;
    chunks.push(Buffer.from(disposition, "utf8"));
    chunks.push(Buffer.from("\r\n", "latin1"));
    chunks.push(
      part.type === "file" ? part.data : Buffer.from(part.value, "utf8"),
    );
    chunks.push(Buffer.from("\r\n", "latin1"));
  }
  chunks.push(Buffer.from(`--${BOUNDARY}--\r\n`, "latin1"));
  return Buffer.concat(chunks);
}

function uploadRequest(parts: readonly Part[]): Request {
  return new Request("http://localhost:3000/api/uploads/claims", {
    method: "POST",
    headers: {
      "content-type": `multipart/form-data; boundary=${BOUNDARY}`,
      "sec-fetch-site": "same-origin",
    },
    body: multipartBody(parts) as unknown as BodyInit,
  });
}

function claimParts(overrides: Record<string, string> = {}): Part[] {
  const fields: Record<string, string> = {
    projectId: ID.project,
    claimTypeId: ID.claimType,
    subject: "Claim subject",
    raisedById: ID.partyA,
    raisedAgainstId: ID.partyB,
    claimedAmountCrore: "12.5",
    letterCount: "1",
    "letters.0.direction": "INCOMING",
    "letters.0.letterTypeId": ID.letterType,
    "letters.0.referenceNo": "REF-1",
    "letters.0.letterDate": "2026-01-01",
    "letters.0.receivedSentDate": "2026-01-02",
    "letters.0.fromPartyId": ID.partyA,
    "letters.0.toPartyId": ID.partyB,
    "letters.0.letterSubject": "Notice",
    "letters.0.summary": "Notice of claim for the service road works.",
    ...overrides,
  };
  return [
    ...Object.entries(fields).map(([name, value]): Part => ({
      type: "field",
      name,
      value,
    })),
    {
      type: "file",
      name: "files.0",
      filename: "scan.pdf",
      data: Buffer.from("pdf"),
    },
  ];
}

function letterParts(overrides: Record<string, string> = {}): Part[] {
  const fields: Record<string, string> = {
    direction: "INCOMING",
    letterTypeId: ID.letterType,
    referenceNo: "REF-2",
    letterDate: "2026-01-03",
    receivedSentDate: "2026-01-04",
    fromPartyId: ID.partyA,
    toPartyId: ID.partyB,
    letterSubject: "Reply",
    summary: "Reply to the notice about the service road.",
    ...overrides,
  };
  return [
    ...Object.entries(fields).map(([name, value]): Part => ({
      type: "field",
      name,
      value,
    })),
    {
      type: "file",
      name: "files",
      filename: "scan.pdf",
      data: Buffer.from("pdf"),
    },
  ];
}

function fakeUser(): CurrentUser {
  return {
    id: "user-1",
    username: "user",
    displayName: "User",
    email: null,
    authSource: "LOCAL",
    mustChangePassword: false,
    role: {
      id: "role-1",
      key: "HO_USER",
      name: "HO User",
      permissions: [],
    },
    scopeGrants: [],
  } as CurrentUser;
}

function parsedClaim(
  tempPath = path.join("staging", "scan.part"),
): ParsedClaimUpload {
  return {
    matter: {
      projectId: ID.project,
      claimTypeId: ID.claimType,
      subject: "Claim subject",
      raisedById: ID.partyA,
      raisedAgainstId: ID.partyB,
      claimedAmountCrore: BigInt(125_000_000),
    },
    values: {},
    letters: [
      {
        letter: {
          direction: "INCOMING",
          letterTypeId: ID.letterType,
          referenceNo: "REF-1",
          letterDate: "2099-01-01",
          receivedSentDate: "2026-01-02",
          fromPartyId: ID.partyA,
          toPartyId: ID.partyB,
          subject: "Notice",
          summary: "Notice of claim for the service road works.",
          referencedCorrespondenceIds: [],
        },
        files: [
          {
            tempPath,
            originalName: "scan.pdf",
            sizeBytes: 3,
            sha256: "abc",
          },
        ],
        futureDateWarnings: [
          { field: "letters.0.letterDate", value: "2099-01-01" },
        ],
      },
    ],
  };
}

function editableMatter() {
  return {
    id: ID.matter,
    number: "NH48-2026-0001",
    entityId: ID.entity,
    projectId: ID.project,
    claimTypeId: ID.claimType,
    statusId: ID.status,
    status: { name: "Open", category: "OPEN" },
    closedAt: null,
    version: 1,
  };
}

function addableMatter() {
  return {
    id: ID.matter,
    number: "NH48-2026-0001",
    projectId: ID.project,
    entityId: ID.entity,
    claimTypeId: ID.claimType,
    project: { code: "NH48" },
    entity: { code: "SPV" },
    correspondence: [{ id: ID.correspondence }],
  };
}

let stagingRoot: string;

beforeEach(async () => {
  vi.resetAllMocks();
  stagingRoot = await mkdtemp(path.join(tmpdir(), "task7-future-date-"));
  vi.stubEnv("STAGING_ROOT", stagingRoot);

  mocks.can.mockReturnValue(true);
  mocks.canAny.mockReturnValue(true);
  mocks.scopeWhere.mockReturnValue({});
  mocks.projectScopeWhere.mockReturnValue({});
  mocks.projectFindFirst.mockResolvedValue({
    id: ID.project,
    code: "NH48",
    entityId: ID.entity,
    entity: { code: "SPV" },
  });
  mocks.statusFindFirst.mockResolvedValue({ id: ID.status });
  mocks.documentTypeFindMany.mockResolvedValue([{ id: ID.letterType }]);
  mocks.documentTypeFindFirst.mockResolvedValue({ id: ID.letterType });
  mocks.matterFindMany.mockResolvedValue([]);
  mocks.matterCreate.mockResolvedValue({ id: ID.matter });
  mocks.matterUpdate.mockResolvedValue({ count: 1 });
  mocks.correspondenceCreate.mockResolvedValue({ id: ID.correspondence });
  mocks.correspondenceCreateMany.mockResolvedValue({ count: 0 });
  mocks.correspondenceFindFirstOrThrow.mockResolvedValue({
    id: ID.correspondence,
  });
  mocks.documentCreate.mockResolvedValue({ id: "document-1" });
  mocks.resolveMatterAssignments.mockResolvedValue({
    ok: true,
    priority: null,
    ownerUserId: null,
    hoHandlerUserId: null,
    dueDate: null,
  });
  mocks.logAudit.mockResolvedValue({});
  mocks.discardUpload.mockResolvedValue(undefined);
  mocks.commitStagedUpload.mockResolvedValue({
    storagePath: "SPV/NH48/NH48-2026-0001/letter/scan.pdf",
    storageProvider: "LOCAL",
    storageKey: "SPV/NH48/NH48-2026-0001/letter/scan.pdf",
    originalName: "scan.pdf",
    sizeBytes: BigInt(3),
    mimeType: "application/pdf",
    sha256: "abc",
    scanStatus: "CLEAN",
    scanMode: "local-signature",
  });
  mocks.transaction.mockImplementation(
    async (callback: (tx: unknown) => Promise<unknown>) =>
      callback({
        matter: {
          findMany: mocks.matterFindMany,
          create: mocks.matterCreate,
          update: mocks.matterUpdate,
        },
        correspondence: {
          create: mocks.correspondenceCreate,
          createMany: mocks.correspondenceCreateMany,
          findFirstOrThrow: mocks.correspondenceFindFirstOrThrow,
        },
        document: { create: mocks.documentCreate },
      }),
  );
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(stagingRoot, { recursive: true, force: true });
});

describe("future-date parsing", () => {
  it("blocks a future letter date with a field error and no staged leftovers", async () => {
    const result = await parseClaimUpload(
      uploadRequest(claimParts({ "letters.0.letterDate": "2026-12-07" })),
      { ...POLICY, futureDatePolicy: "block" },
      "2026-12-06",
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(400);
      expect(result.fieldErrors?.["letters.0.letterDate"]).toMatch(/future/i);
    }
    expect(await readdir(stagingRoot)).toEqual([]);
  });

  it("blocks a future received/sent date on the add-letter path", async () => {
    const result = await parseLetterUpload(
      uploadRequest(letterParts({ receivedSentDate: "2026-12-07" })),
      { ...POLICY, futureDatePolicy: "block" },
      "2026-12-06",
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.fieldErrors?.receivedSentDate).toMatch(/future/i);
    }
    expect(await readdir(stagingRoot)).toEqual([]);
  });

  it("warns but returns a parsable letter under the warn policy", async () => {
    const result = await parseClaimUpload(
      uploadRequest(claimParts({ "letters.0.letterDate": "2026-12-07" })),
      POLICY,
      "2026-12-06",
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.letters[0].futureDateWarnings).toEqual([
        { field: "letters.0.letterDate", value: "2026-12-07" },
      ]);
    }
  });

  it("ignores a future matter due date under the block policy", async () => {
    const result = await parseClaimUpload(
      uploadRequest(claimParts({ dueDate: "2099-12-31" })),
      { ...POLICY, futureDatePolicy: "block" },
      "2026-12-06",
    );

    expect(result.ok).toBe(true);
  });
});

describe("future-date audit metadata", () => {
  it("saves a warned claim and records futureDateWarnings on correspondence.create", async () => {
    const result = await createClaimFromUpload(fakeUser(), parsedClaim());

    expect(result).toEqual({
      ok: true,
      matterId: ID.matter,
      warnings: [{ field: "letters.0.letterDate", value: "2099-01-01" }],
    });
    expect(mocks.matterCreate).toHaveBeenCalledOnce();
    expect(mocks.commitStagedUpload).toHaveBeenCalledOnce();
    expect(mocks.documentCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ scanStatus: "CLEAN" }),
    });

    const correspondenceAudit = mocks.logAudit.mock.calls
      .map(([, event]) => event)
      .find((event) => event.action === "correspondence.create");
    expect(correspondenceAudit?.meta).toEqual(
      expect.objectContaining({
        futureDateWarnings: [
          { field: "letters.0.letterDate", value: "2099-01-01" },
        ],
      }),
    );
    expect(mocks.discardUpload).not.toHaveBeenCalled();
  });

  it("stops before any database write when create is globally denied", async () => {
    mocks.canAny.mockReturnValue(false);

    const result = await createClaimFromUpload(fakeUser(), parsedClaim());

    expect(result).toMatchObject({ ok: false, status: 403 });
    expect(mocks.matterCreate).not.toHaveBeenCalled();
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("rejects a project outside create scope before any write", async () => {
    mocks.projectFindFirst.mockResolvedValue(null);

    const result = await createClaimFromUpload(fakeUser(), parsedClaim());

    expect(result).toMatchObject({
      ok: false,
      status: 400,
      fieldErrors: { projectId: expect.stringMatching(/active project/i) },
    });
    expect(mocks.matterCreate).not.toHaveBeenCalled();
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("rejects a scoped create denial before any write", async () => {
    mocks.can.mockReturnValue(false);

    const result = await createClaimFromUpload(fakeUser(), parsedClaim());

    expect(result).toMatchObject({
      ok: false,
      status: 403,
      fieldErrors: { projectId: expect.stringMatching(/permission/i) },
    });
    expect(mocks.matterCreate).not.toHaveBeenCalled();
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("rejects a reference to a letter from another matter", async () => {
    mocks.matterFindFirst
      .mockResolvedValueOnce(editableMatter())
      .mockResolvedValueOnce(addableMatter());
    const upload = parsedClaim().letters[0];
    upload.letter.referencedCorrespondenceIds = [ID.otherCorrespondence];

    const result = await addLetterFromUpload(fakeUser(), ID.matter, upload);

    expect(result).toMatchObject({
      ok: false,
      status: 400,
      fieldErrors: { referencedCorrespondenceIds: expect.any(String) },
    });
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("rejects an inactive or missing letter type before the transaction", async () => {
    mocks.matterFindFirst
      .mockResolvedValueOnce(editableMatter())
      .mockResolvedValueOnce(addableMatter());
    mocks.documentTypeFindFirst.mockResolvedValue(null);

    const result = await addLetterFromUpload(
      fakeUser(),
      ID.matter,
      parsedClaim().letters[0],
    );

    expect(result).toMatchObject({
      ok: false,
      status: 400,
      fieldErrors: { letterTypeId: expect.any(String) },
    });
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("blocks a closed matter before the add-letter transaction", async () => {
    mocks.matterFindFirst.mockResolvedValueOnce({
      id: ID.matter,
      number: "NH48-2026-0001",
      entityId: ID.entity,
      projectId: ID.project,
      claimTypeId: ID.claimType,
      statusId: ID.status,
      status: { name: "Closed", category: "CLOSED" },
      closedAt: new Date("2026-02-01T00:00:00.000Z"),
      version: 1,
    });

    const result = await addLetterFromUpload(
      fakeUser(),
      ID.matter,
      parsedClaim().letters[0],
    );

    expect(result).toMatchObject({ ok: false, status: 409 });
    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(mocks.commitStagedUpload).not.toHaveBeenCalled();
  });

  it("adds a letter and records its future-date warnings in the audit", async () => {
    mocks.matterFindFirst
      .mockResolvedValueOnce({
        id: ID.matter,
        number: "NH48-2026-0001",
        entityId: ID.entity,
        projectId: ID.project,
        claimTypeId: ID.claimType,
        statusId: ID.status,
        status: { name: "Open", category: "OPEN" },
        closedAt: null,
        version: 1,
      })
      .mockResolvedValueOnce({
        id: ID.matter,
        number: "NH48-2026-0001",
        projectId: ID.project,
        entityId: ID.entity,
        claimTypeId: ID.claimType,
        project: { code: "NH48" },
        entity: { code: "SPV" },
        correspondence: [{ id: ID.correspondence }],
      });

    const result = await addLetterFromUpload(
      fakeUser(),
      ID.matter,
      parsedClaim().letters[0],
    );

    expect(result).toEqual({
      ok: true,
      matterId: ID.matter,
      warnings: [{ field: "letters.0.letterDate", value: "2099-01-01" }],
    });
    expect(mocks.correspondenceCreate).toHaveBeenCalledOnce();
    expect(mocks.commitStagedUpload).toHaveBeenCalledOnce();

    const correspondenceAudit = mocks.logAudit.mock.calls
      .map(([, event]) => event)
      .find((event) => event.action === "correspondence.create");
    expect(correspondenceAudit?.meta).toEqual(
      expect.objectContaining({
        matterId: ID.matter,
        futureDateWarnings: [
          { field: "letters.0.letterDate", value: "2099-01-01" },
        ],
      }),
    );
  });

  it("maps a file-content validation failure to 400, not 500", async () => {
    mocks.commitStagedUpload.mockRejectedValueOnce(
      new Error('"scan.pdf" does not match its contents.'),
    );

    const result = await createClaimFromUpload(fakeUser(), parsedClaim());

    expect(result).toMatchObject({
      ok: false,
      status: 400,
      message: expect.stringMatching(/does not match/i),
    });
    expect(mocks.discardUpload).not.toHaveBeenCalled();
  });

  it("discards promoted and staged files when the transaction fails", async () => {
    const pending = path.join(stagingRoot, "pending.part");
    await writeFile(pending, "pdf");
    mocks.documentCreate.mockRejectedValueOnce(new Error("database down"));
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);

    try {
      const result = await createClaimFromUpload(
        fakeUser(),
        parsedClaim(pending),
      );

      expect(result).toMatchObject({ ok: false, status: 500 });
      expect(mocks.discardUpload).toHaveBeenCalledWith(
        expect.objectContaining({
          storagePath: "SPV/NH48/NH48-2026-0001/letter/scan.pdf",
          storageProvider: "LOCAL",
        }),
      );
      expect(await readdir(stagingRoot)).toEqual([]);
    } finally {
      consoleError.mockRestore();
    }
  });
});
