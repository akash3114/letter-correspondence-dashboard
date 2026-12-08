import { Buffer } from "node:buffer";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ID = {
  matter: "11111111-1111-4111-8111-111111111111",
  project: "22222222-2222-4222-8222-222222222222",
  claimType: "33333333-3333-4333-8333-333333333333",
  partyA: "44444444-4444-4444-8444-444444444444",
  partyB: "55555555-5555-4555-8555-555555555555",
  letterType: "66666666-6666-4666-8666-666666666666",
};

const mocks = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  canAny: vi.fn(),
  can: vi.fn(),
  createClaimFromUpload: vi.fn(),
  addLetterFromUpload: vi.fn(),
  getEditableMatterState: vi.fn(),
  getUploadPolicy: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ getCurrentUser: mocks.getCurrentUser }));
vi.mock("@/lib/authz", () => ({
  canAny: mocks.canAny,
  can: mocks.can,
  scopeWhere: vi.fn(),
  projectScopeWhere: vi.fn(),
}));
vi.mock("@/lib/claims/create-claim", () => ({
  createClaimFromUpload: mocks.createClaimFromUpload,
}));
vi.mock("@/lib/claims/add-letter", () => ({
  addLetterFromUpload: mocks.addLetterFromUpload,
}));
vi.mock("@/lib/matters", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/matters")>();
  return { ...actual, getEditableMatterState: mocks.getEditableMatterState };
});
vi.mock("@/lib/uploads/policy", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/uploads/policy")>();
  return { ...actual, getUploadPolicy: mocks.getUploadPolicy };
});

import { POST as addLetterPOST } from "@/app/api/uploads/claims/[id]/letters/route";
import { POST as createClaimPOST } from "@/app/api/uploads/claims/route";

const BOUNDARY = "----task7UploadBoundary";
const POLICY = {
  maxFileSizeBytes: 10,
  maxFilesPerLetter: 10,
  maxTotalBytes: 20,
  allowedExtensions: [".pdf"],
  futureDatePolicy: "warn" as const,
};

type Part =
  | { type: "field"; name: string; value: string }
  | {
      type: "file";
      name: string;
      filename: string;
      data: Buffer;
      contentType?: string;
    };

function multipartBody(parts: readonly Part[]): Buffer {
  const chunks: Buffer[] = [];
  for (const part of parts) {
    chunks.push(Buffer.from(`--${BOUNDARY}\r\n`, "latin1"));
    const disposition =
      part.type === "file"
        ? `Content-Disposition: form-data; name="${part.name}"; filename="${part.filename}"\r\n`
        : `Content-Disposition: form-data; name="${part.name}"\r\n`;
    chunks.push(Buffer.from(disposition, "utf8"));
    if (part.type === "file" && part.contentType) {
      chunks.push(
        Buffer.from(`Content-Type: ${part.contentType}\r\n`, "latin1"),
      );
    }
    chunks.push(Buffer.from("\r\n", "latin1"));
    chunks.push(
      part.type === "file" ? part.data : Buffer.from(part.value, "utf8"),
    );
    chunks.push(Buffer.from("\r\n", "latin1"));
  }
  chunks.push(Buffer.from(`--${BOUNDARY}--\r\n`, "latin1"));
  return Buffer.concat(chunks);
}

function uploadRequest(
  parts: readonly Part[],
  headers: Record<string, string | undefined> = {},
): Request {
  const merged = new Headers({
    "content-type": `multipart/form-data; boundary=${BOUNDARY}`,
    "sec-fetch-site": "same-origin",
  });
  for (const [key, value] of Object.entries(headers)) {
    if (value === undefined) merged.delete(key);
    else merged.set(key, value);
  }
  return new Request("http://localhost:3000/api/uploads/claims", {
    method: "POST",
    headers: merged,
    body: multipartBody(parts) as unknown as BodyInit,
  });
}

function claimParts(fileData = Buffer.from("pdf")): Part[] {
  return [
    { type: "field", name: "projectId", value: ID.project },
    { type: "field", name: "claimTypeId", value: ID.claimType },
    { type: "field", name: "subject", value: "Claim subject" },
    { type: "field", name: "raisedById", value: ID.partyA },
    { type: "field", name: "raisedAgainstId", value: ID.partyB },
    { type: "field", name: "claimedAmountCrore", value: "12.5" },
    { type: "field", name: "letterCount", value: "1" },
    { type: "field", name: "letters.0.direction", value: "INCOMING" },
    { type: "field", name: "letters.0.letterTypeId", value: ID.letterType },
    { type: "field", name: "letters.0.referenceNo", value: "REF-1" },
    { type: "field", name: "letters.0.letterDate", value: "2026-01-01" },
    {
      type: "field",
      name: "letters.0.receivedSentDate",
      value: "2026-01-02",
    },
    { type: "field", name: "letters.0.fromPartyId", value: ID.partyA },
    { type: "field", name: "letters.0.toPartyId", value: ID.partyB },
    { type: "field", name: "letters.0.letterSubject", value: "Notice" },
    {
      type: "field",
      name: "letters.0.summary",
      value: "Notice of claim for the service road works.",
    },
    {
      type: "file",
      name: "files.0",
      filename: "scan.pdf",
      contentType: "application/pdf",
      data: fileData,
    },
  ];
}

function letterParts(fileData = Buffer.from("pdf")): Part[] {
  return [
    { type: "field", name: "direction", value: "INCOMING" },
    { type: "field", name: "letterTypeId", value: ID.letterType },
    { type: "field", name: "referenceNo", value: "REF-2" },
    { type: "field", name: "letterDate", value: "2026-01-03" },
    { type: "field", name: "receivedSentDate", value: "2026-01-04" },
    { type: "field", name: "fromPartyId", value: ID.partyA },
    { type: "field", name: "toPartyId", value: ID.partyB },
    { type: "field", name: "letterSubject", value: "Reply" },
    {
      type: "field",
      name: "summary",
      value: "Reply to the notice about the service road.",
    },
    {
      type: "file",
      name: "files",
      filename: "scan.pdf",
      contentType: "application/pdf",
      data: fileData,
    },
  ];
}

function user(overrides: Record<string, unknown> = {}) {
  return {
    id: "user-1",
    mustChangePassword: false,
    role: { key: "HO_USER", permissions: [] },
    scopeGrants: [],
    ...overrides,
  };
}

let stagingRoot: string;

async function clearStaging(): Promise<void> {
  await rm(stagingRoot, { recursive: true, force: true });
  await mkdir(stagingRoot, { recursive: true });
}

beforeEach(async () => {
  vi.resetAllMocks();
  stagingRoot = await mkdtemp(path.join(tmpdir(), "task7-upload-route-"));
  vi.stubEnv("STAGING_ROOT", stagingRoot);
  mocks.getCurrentUser.mockResolvedValue(user());
  mocks.canAny.mockResolvedValue(true);
  mocks.can.mockResolvedValue(true);
  mocks.getUploadPolicy.mockResolvedValue(POLICY);
  mocks.createClaimFromUpload.mockResolvedValue({
    ok: true,
    matterId: ID.matter,
    warnings: [],
  });
  mocks.addLetterFromUpload.mockResolvedValue({
    ok: true,
    matterId: ID.matter,
    warnings: [],
  });
  mocks.getEditableMatterState.mockResolvedValue({
    id: ID.matter,
    status: { category: "OPEN" },
    closedAt: null,
  });
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(stagingRoot, { recursive: true, force: true });
});

describe("same-origin upload protection", () => {
  it("rejects a mismatched Origin before authentication or body parsing", async () => {
    const response = await createClaimPOST(
      uploadRequest(claimParts(), {
        origin: "https://evil.example",
        "sec-fetch-site": "cross-site",
      }),
    );

    expect(response.status).toBe(403);
    expect(mocks.getCurrentUser).not.toHaveBeenCalled();
    expect(mocks.createClaimFromUpload).not.toHaveBeenCalled();
  });

  it.each([
    ["same-origin", 201],
    ["none", 201],
    ["cross-site", 403],
    [undefined, 403],
  ])(
    "allows a missing Origin only when Sec-Fetch-Site is %s",
    async (fetchSite, expected) => {
      const response = await createClaimPOST(
        uploadRequest(claimParts(), {
          origin: undefined,
          "sec-fetch-site": fetchSite,
        }),
      );

      expect(response.status).toBe(expected);
    },
  );

  it("pins the accepted origin when APP_ORIGIN is configured", async () => {
    vi.stubEnv("APP_ORIGIN", "https://app.example");

    const allowed = await createClaimPOST(
      uploadRequest(claimParts(), {
        origin: "https://app.example",
        "sec-fetch-site": undefined,
      }),
    );
    expect(allowed.status).toBe(201);

    const requestHost = await createClaimPOST(
      uploadRequest(claimParts(), {
        origin: "http://localhost:3000",
        "sec-fetch-site": undefined,
      }),
    );
    expect(requestHost.status).toBe(403);

    const mismatched = await createClaimPOST(
      uploadRequest(claimParts(), {
        origin: "https://evil.example",
        "sec-fetch-site": undefined,
      }),
    );
    expect(mismatched.status).toBe(403);
  });

  it("accepts a matching Origin even without Sec-Fetch-Site", async () => {
    const response = await createClaimPOST(
      uploadRequest(claimParts(), {
        origin: "http://localhost:3000",
        "sec-fetch-site": undefined,
      }),
    );

    expect(response.status).toBe(201);
  });
});

describe("upload route authentication and authorization", () => {
  it("returns 401 without an authenticated session", async () => {
    mocks.getCurrentUser.mockResolvedValue(null);

    const response = await createClaimPOST(uploadRequest(claimParts()));

    expect(response.status).toBe(401);
    expect(mocks.createClaimFromUpload).not.toHaveBeenCalled();
  });

  it("returns 401 when the user must still change their password", async () => {
    mocks.getCurrentUser.mockResolvedValue(user({ mustChangePassword: true }));

    const response = await createClaimPOST(uploadRequest(claimParts()));

    expect(response.status).toBe(401);
  });

  it("returns 403 when the user cannot create claims", async () => {
    mocks.canAny.mockResolvedValue(false);

    const response = await createClaimPOST(uploadRequest(claimParts()));

    expect(response.status).toBe(403);
    expect(mocks.createClaimFromUpload).not.toHaveBeenCalled();
    expect(await readdir(stagingRoot)).toEqual([]);
  });
});

describe("upload policy boundaries", () => {
  it("accepts exactly the mocked per-file limit", async () => {
    const response = await createClaimPOST(
      uploadRequest(claimParts(Buffer.alloc(POLICY.maxFileSizeBytes, 0x25))),
    );

    expect(response.status).toBe(201);
    expect(mocks.createClaimFromUpload).toHaveBeenCalledOnce();
  });

  it("rejects one byte over the per-file limit without trusting Content-Length", async () => {
    const response = await createClaimPOST(
      uploadRequest(
        claimParts(Buffer.alloc(POLICY.maxFileSizeBytes + 1, 0x25)),
        {
          "content-length": "1",
        },
      ),
    );

    expect(response.status).toBe(413);
    expect(mocks.createClaimFromUpload).not.toHaveBeenCalled();
    expect(await readdir(stagingRoot)).toEqual([]);
  });

  it("accepts exactly the mocked total limit", async () => {
    mocks.getUploadPolicy.mockResolvedValue({
      ...POLICY,
      maxTotalBytes: POLICY.maxFileSizeBytes * 2,
    });
    const parts = claimParts(Buffer.alloc(POLICY.maxFileSizeBytes));
    parts.push({
      type: "file",
      name: "files.0",
      filename: "scan-2.pdf",
      contentType: "application/pdf",
      data: Buffer.alloc(POLICY.maxFileSizeBytes),
    });

    const response = await createClaimPOST(uploadRequest(parts));

    expect(response.status).toBe(201);
    expect(mocks.createClaimFromUpload).toHaveBeenCalledOnce();
  });

  it("rejects a total above the mocked ten-file total even when each file is legal", async () => {
    mocks.getUploadPolicy.mockResolvedValue({
      ...POLICY,
      maxTotalBytes: POLICY.maxFileSizeBytes * 2,
    });
    const parts = claimParts(Buffer.alloc(POLICY.maxFileSizeBytes, 0x25));
    parts.push({
      type: "file",
      name: "files.0",
      filename: "scan-2.pdf",
      contentType: "application/pdf",
      data: Buffer.alloc(POLICY.maxFileSizeBytes, 0x25),
    });
    parts.push({
      type: "file",
      name: "files.0",
      filename: "scan-3.pdf",
      contentType: "application/pdf",
      data: Buffer.from("x"),
    });

    const response = await createClaimPOST(uploadRequest(parts));

    expect(response.status).toBe(413);
    expect(mocks.createClaimFromUpload).not.toHaveBeenCalled();
    expect(await readdir(stagingRoot)).toEqual([]);
  });

  it("applies the total budget per letter across a multi-letter create", async () => {
    mocks.getUploadPolicy.mockResolvedValue({
      ...POLICY,
      maxTotalBytes: POLICY.maxFileSizeBytes * 2,
    });
    const parts = claimParts(Buffer.alloc(POLICY.maxFileSizeBytes)).map(
      (part) =>
        part.type === "field" && part.name === "letterCount"
          ? { ...part, value: "2" }
          : part,
    );
    parts.push({
      type: "file",
      name: "files.0",
      filename: "scan-2.pdf",
      contentType: "application/pdf",
      data: Buffer.alloc(POLICY.maxFileSizeBytes),
    });
    parts.push(
      { type: "field", name: "letters.1.direction", value: "INCOMING" },
      {
        type: "field",
        name: "letters.1.letterTypeId",
        value: ID.letterType,
      },
      { type: "field", name: "letters.1.referenceNo", value: "REF-2" },
      {
        type: "field",
        name: "letters.1.letterDate",
        value: "2026-01-03",
      },
      {
        type: "field",
        name: "letters.1.receivedSentDate",
        value: "2026-01-04",
      },
      { type: "field", name: "letters.1.fromPartyId", value: ID.partyA },
      { type: "field", name: "letters.1.toPartyId", value: ID.partyB },
      {
        type: "field",
        name: "letters.1.letterSubject",
        value: "Reply",
      },
      {
        type: "field",
        name: "letters.1.summary",
        value: "Reply to the notice about the service road.",
      },
      {
        type: "file",
        name: "files.1",
        filename: "scan-3.pdf",
        contentType: "application/pdf",
        data: Buffer.alloc(POLICY.maxFileSizeBytes),
      },
      {
        type: "file",
        name: "files.1",
        filename: "scan-4.pdf",
        contentType: "application/pdf",
        data: Buffer.alloc(POLICY.maxFileSizeBytes),
      },
    );

    const response = await createClaimPOST(uploadRequest(parts));

    expect(response.status).toBe(201);
    expect(mocks.createClaimFromUpload).toHaveBeenCalledOnce();
  });

  it("accepts ten files for one letter and rejects eleven", async () => {
    mocks.getUploadPolicy.mockResolvedValue({
      ...POLICY,
      maxTotalBytes: 1000,
    });
    const ten = claimParts(Buffer.from("x"));
    for (let index = 1; index < 10; index += 1) {
      ten.push({
        type: "file",
        name: "files.0",
        filename: `scan-${index}.pdf`,
        contentType: "application/pdf",
        data: Buffer.from("x"),
      });
    }

    expect((await createClaimPOST(uploadRequest(ten))).status).toBe(201);
    expect(mocks.createClaimFromUpload).toHaveBeenCalledOnce();

    // The mocked domain function does not consume staged files, so isolate the
    // second request from the successful request's staged fixtures.
    await clearStaging();
    mocks.createClaimFromUpload.mockClear();
    const eleven = [
      ...ten,
      {
        type: "file" as const,
        name: "files.0",
        filename: "scan-11.pdf",
        contentType: "application/pdf",
        data: Buffer.from("x"),
      },
    ];

    const response = await createClaimPOST(uploadRequest(eleven));

    expect(response.status).toBe(413);
    expect(mocks.createClaimFromUpload).not.toHaveBeenCalled();
    expect(await readdir(stagingRoot)).toEqual([]);
  });
});

describe("upload validation and cleanup", () => {
  it("blocks a future date before the domain write and cleans staged files", async () => {
    mocks.getUploadPolicy.mockResolvedValue({
      ...POLICY,
      futureDatePolicy: "block",
    });
    const parts = claimParts().map((part) =>
      part.type === "field" && part.name === "letters.0.letterDate"
        ? { ...part, value: "2099-01-01" }
        : part,
    );

    const response = await createClaimPOST(uploadRequest(parts));
    const payload = await response.json();

    expect(response.status).toBe(400);
    expect(payload.fieldErrors?.["letters.0.letterDate"]).toMatch(/future/i);
    expect(mocks.createClaimFromUpload).not.toHaveBeenCalled();
    expect(await readdir(stagingRoot)).toEqual([]);
  });

  it("returns 400 field errors without staging leftovers", async () => {
    const parts = claimParts().filter(
      (part) => !(part.type === "field" && part.name === "subject"),
    );

    const response = await createClaimPOST(uploadRequest(parts));
    const payload = await response.json();

    expect(response.status).toBe(400);
    expect(payload.fieldErrors?.subject).toMatch(/required/i);
    expect(mocks.createClaimFromUpload).not.toHaveBeenCalled();
    expect(await readdir(stagingRoot)).toEqual([]);
  });

  it("rejects an oversized form field before the domain write", async () => {
    const parts = claimParts().filter(
      (part) => !(part.type === "field" && part.name === "letters.0.summary"),
    );
    parts.push({
      type: "field",
      name: "letters.0.summary",
      value: "x".repeat(70 * 1024),
    });

    const response = await createClaimPOST(uploadRequest(parts));

    expect(response.status).toBe(413);
    expect(mocks.createClaimFromUpload).not.toHaveBeenCalled();
    expect(await readdir(stagingRoot)).toEqual([]);
  });

  it("discards files staged before a later file validation failure", async () => {
    const parts = claimParts();
    parts.push({
      type: "file",
      name: "files.0",
      filename: "script.exe",
      contentType: "application/octet-stream",
      data: Buffer.from("MZ"),
    });

    const response = await createClaimPOST(uploadRequest(parts));

    expect(response.status).toBe(400);
    expect(await readdir(stagingRoot)).toEqual([]);
    expect(mocks.createClaimFromUpload).not.toHaveBeenCalled();
  });

  it("returns a sanitized 400 for a malformed multipart request", async () => {
    const request = new Request("http://localhost:3000/api/uploads/claims", {
      method: "POST",
      headers: {
        "content-type": "multipart/form-data; boundary=missing",
        "sec-fetch-site": "same-origin",
      },
      body: "not actually multipart",
    });

    const response = await createClaimPOST(request);

    expect(response.status).toBe(400);
    expect(await response.text()).not.toMatch(/stack|at /);
  });

  it("maps a domain failure to its sanitized status", async () => {
    mocks.createClaimFromUpload.mockResolvedValue({
      ok: false,
      status: 409,
      message: "This claim is closed and read-only.",
    });

    const response = await createClaimPOST(uploadRequest(claimParts()));
    const payload = await response.json();

    expect(response.status).toBe(409);
    expect(payload.error).toBe("This claim is closed and read-only.");
  });

  it("returns 201 with the future-date warnings on a warned save", async () => {
    mocks.createClaimFromUpload.mockResolvedValue({
      ok: true,
      matterId: ID.matter,
      warnings: [{ field: "letters.0.letterDate", value: "2099-01-01" }],
    });

    const response = await createClaimPOST(uploadRequest(claimParts()));
    const payload = await response.json();

    expect(response.status).toBe(201);
    expect(payload.warnings).toEqual([
      { field: "letters.0.letterDate", value: "2099-01-01" },
    ]);
  });

  it("returns a sanitized 500 and cleans staged files on an unexpected failure", async () => {
    mocks.createClaimFromUpload.mockRejectedValue(new Error("raw db detail"));
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);

    try {
      const response = await createClaimPOST(uploadRequest(claimParts()));
      const text = await response.text();

      expect(response.status).toBe(500);
      expect(text).not.toMatch(/raw db detail|stack|at /);
      expect(await readdir(stagingRoot)).toEqual([]);
    } finally {
      consoleError.mockRestore();
    }
  });

  it("rejects a non-multipart content type before parsing", async () => {
    const request = new Request("http://localhost:3000/api/uploads/claims", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "sec-fetch-site": "same-origin",
      },
      body: "{}",
    });

    const response = await createClaimPOST(request);

    expect(response.status).toBe(400);
  });
});

describe("add-letter upload route", () => {
  function addRequest(parts = letterParts()): Request {
    return new Request(
      `http://localhost:3000/api/uploads/claims/${ID.matter}/letters`,
      {
        method: "POST",
        headers: {
          "content-type": `multipart/form-data; boundary=${BOUNDARY}`,
          "sec-fetch-site": "same-origin",
        },
        body: multipartBody(parts) as unknown as BodyInit,
      },
    );
  }

  it("rejects a mismatched Origin on the add-letter route", async () => {
    const request = addRequest();
    request.headers.set("origin", "https://evil.example");
    request.headers.set("sec-fetch-site", "cross-site");

    const response = await addLetterPOST(request, {
      params: Promise.resolve({ id: ID.matter }),
    });

    expect(response.status).toBe(403);
    expect(mocks.addLetterFromUpload).not.toHaveBeenCalled();
  });

  it("returns 401 without a session on the add-letter route", async () => {
    mocks.getCurrentUser.mockResolvedValue(null);

    const response = await addLetterPOST(addRequest(), {
      params: Promise.resolve({ id: ID.matter }),
    });

    expect(response.status).toBe(401);
    expect(mocks.addLetterFromUpload).not.toHaveBeenCalled();
  });

  it("returns 403 without create permission on the add-letter route", async () => {
    mocks.canAny.mockResolvedValue(false);

    const response = await addLetterPOST(addRequest(), {
      params: Promise.resolve({ id: ID.matter }),
    });

    expect(response.status).toBe(403);
    expect(mocks.addLetterFromUpload).not.toHaveBeenCalled();
    expect(await readdir(stagingRoot)).toEqual([]);
  });

  it("keeps the add-letter route at one letter's file budget", async () => {
    mocks.getUploadPolicy.mockResolvedValue({
      ...POLICY,
      maxTotalBytes: 1000,
    });
    const parts = letterParts();
    for (let index = 1; index < 11; index += 1) {
      parts.push({
        type: "file",
        name: "files",
        filename: `scan-${index}.pdf`,
        contentType: "application/pdf",
        data: Buffer.from("x"),
      });
    }

    const response = await addLetterPOST(addRequest(parts), {
      params: Promise.resolve({ id: ID.matter }),
    });
    const payload = await response.json();

    expect(response.status).toBe(413);
    expect(payload.error).toMatch(/per upload/i);
    expect(mocks.addLetterFromUpload).not.toHaveBeenCalled();
    expect(await readdir(stagingRoot)).toEqual([]);
  });

  it("returns 201 and passes the parsed letter to the domain function", async () => {
    const response = await addLetterPOST(addRequest(), {
      params: Promise.resolve({ id: ID.matter }),
    });

    expect(response.status).toBe(201);
    expect(mocks.addLetterFromUpload).toHaveBeenCalledOnce();
    const [calledUser, calledId, parsed] =
      mocks.addLetterFromUpload.mock.calls[0];
    expect(calledUser).toEqual(user());
    expect(calledId).toBe(ID.matter);
    expect(parsed.files).toHaveLength(1);
    expect(parsed.letter.referenceNo).toBe("REF-2");
  });

  it("rejects a malformed matter id before parsing", async () => {
    const response = await addLetterPOST(addRequest(), {
      params: Promise.resolve({ id: "not-a-uuid" }),
    });

    expect(response.status).toBe(400);
    expect(mocks.addLetterFromUpload).not.toHaveBeenCalled();
  });

  it("rejects a closed matter before parsing or staging the upload", async () => {
    mocks.getEditableMatterState.mockResolvedValue({
      id: ID.matter,
      status: { category: "CLOSED" },
      closedAt: new Date("2026-01-01T00:00:00.000Z"),
    });

    const response = await addLetterPOST(addRequest(), {
      params: Promise.resolve({ id: ID.matter }),
    });

    expect(response.status).toBe(409);
    expect(mocks.getUploadPolicy).not.toHaveBeenCalled();
    expect(mocks.addLetterFromUpload).not.toHaveBeenCalled();
  });

  it("maps a closed matter conflict from the domain function", async () => {
    mocks.addLetterFromUpload.mockResolvedValue({
      ok: false,
      status: 409,
      message: "This claim is closed and read-only.",
    });

    const response = await addLetterPOST(addRequest(), {
      params: Promise.resolve({ id: ID.matter }),
    });

    expect(response.status).toBe(409);
  });
});

describe("Task 7 transport wiring", () => {
  const source = (relative: string) =>
    readFileSync(new URL(`../${relative}`, import.meta.url), "utf8");

  it("posts both forms to the streaming API routes instead of Server Actions", () => {
    const newForm = source("components/matters/new-matter-form.tsx");
    const addForm = source("components/matters/add-letter-form.tsx");

    expect(newForm).toContain("/api/uploads/claims");
    expect(newForm).toContain('fetch("/api/uploads/claims", {');
    expect(newForm).toContain("fetch(");
    expect(newForm).not.toContain("useActionState");
    expect(newForm).not.toMatch(/\baction=/);
    expect(addForm).toContain("/api/uploads/claims/${matterId}/letters");
    expect(addForm).toContain("fetch(");
    expect(addForm).not.toContain("useActionState");
    expect(addForm).not.toMatch(/\baction=/);
  });

  it("shows the future-date notice on the matter detail page", () => {
    const detail = source("app/(workspace)/claims/[id]/page.tsx");

    expect(detail).toContain("future-date");
    expect(detail).toMatch(/notice/);
    expect(detail).toContain('role="alert"');
  });

  it("excludes uploads from proxy body buffering", () => {
    expect(source("proxy.ts")).toContain("api/uploads");
  });

  it("no longer uses the 26 MB Server Action upload ceiling", () => {
    const config = source("next.config.ts");

    expect(config).not.toMatch(
      /serverActions:\s*\{[^}]*bodySizeLimit:\s*"26mb"/s,
    );
    expect(config).toContain('proxyClientMaxBodySize: "26mb"');
    expect(config).toContain("bodySizeLimit");
    expect(config).toContain("1mb");
  });

  it("never buffers an upload with request.formData or File.size", () => {
    const route = source("app/api/uploads/claims/route.ts");
    const addRoute = source("app/api/uploads/claims/[id]/letters/route.ts");

    expect(route).not.toContain("formData(");
    expect(addRoute).not.toContain("formData(");
    expect(route).not.toMatch(/\.size\b/);
    expect(addRoute).not.toMatch(/\.size\b/);
  });
});
