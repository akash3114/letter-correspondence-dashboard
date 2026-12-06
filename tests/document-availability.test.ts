import { beforeEach, describe, expect, it, vi } from "vitest";

const ID = {
  matter: "11111111-1111-4111-8111-111111111111",
  project: "22222222-2222-4222-8222-222222222222",
  claimType: "33333333-3333-4333-8333-333333333333",
  partyA: "44444444-4444-4444-8444-444444444444",
  partyB: "55555555-5555-4555-8555-555555555555",
  letterType: "66666666-6666-4666-8666-666666666666",
  status: "77777777-7777-4777-8777-777777777777",
  correspondence: "88888888-8888-4888-8888-888888888888",
};

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  getCurrentUser: vi.fn(),
  can: vi.fn(),
  canAny: vi.fn(),
  scopeWhere: vi.fn(),
  projectScopeWhere: vi.fn(),
  logAudit: vi.fn(),
  revalidatePath: vi.fn(),
  redirect: vi.fn(),
  saveUpload: vi.fn(),
  discardUpload: vi.fn(),
  streamDocument: vi.fn(),
  scanningAvailable: vi.fn(),
  matterFindFirst: vi.fn(),
  matterFindMany: vi.fn(),
  matterCreate: vi.fn(),
  matterUpdate: vi.fn(),
  projectFindFirst: vi.fn(),
  statusFindFirst: vi.fn(),
  documentTypeFindMany: vi.fn(),
  documentTypeFindFirst: vi.fn(),
  correspondenceCreate: vi.fn(),
  correspondenceReferencesCreateMany: vi.fn(),
  correspondenceFindFirstOrThrow: vi.fn(),
  documentCreate: vi.fn(),
  documentFindFirst: vi.fn(),
  transaction: vi.fn(),
  settingFindMany: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  requireUser: mocks.requireUser,
  getCurrentUser: mocks.getCurrentUser,
}));
vi.mock("@/lib/authz", () => ({
  can: mocks.can,
  canAny: mocks.canAny,
  scopeWhere: mocks.scopeWhere,
  projectScopeWhere: mocks.projectScopeWhere,
}));
vi.mock("@/lib/audit", () => ({ logAudit: mocks.logAudit }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/navigation", () => ({
  redirect: mocks.redirect,
  notFound: vi.fn(),
}));
vi.mock("@/lib/storage", () => ({
  saveUpload: mocks.saveUpload,
  discardUpload: mocks.discardUpload,
  streamDocument: mocks.streamDocument,
  isUploadScanningAvailable: mocks.scanningAvailable,
}));

vi.mock("@/lib/db", () => ({
  db: {
    matter: {
      create: mocks.matterCreate,
      update: mocks.matterUpdate,
      findMany: mocks.matterFindMany,
      findFirst: mocks.matterFindFirst,
    },
    correspondence: {
      create: mocks.correspondenceCreate,
      createMany: mocks.correspondenceReferencesCreateMany,
      findFirstOrThrow: mocks.correspondenceFindFirstOrThrow,
    },
    document: {
      create: mocks.documentCreate,
      findFirst: mocks.documentFindFirst,
    },
    project: { findFirst: mocks.projectFindFirst },
    status: { findFirst: mocks.statusFindFirst },
    documentType: {
      findMany: mocks.documentTypeFindMany,
      findFirst: mocks.documentTypeFindFirst,
    },
    setting: { findMany: mocks.settingFindMany },
    $transaction: mocks.transaction,
  },
}));

function transactionClient() {
  return {
    matter: {
      create: mocks.matterCreate,
      update: mocks.matterUpdate,
      findMany: mocks.matterFindMany,
      findFirst: mocks.matterFindFirst,
    },
    correspondence: {
      create: mocks.correspondenceCreate,
      createMany: mocks.correspondenceReferencesCreateMany,
      findFirstOrThrow: mocks.correspondenceFindFirstOrThrow,
    },
    document: { create: mocks.documentCreate },
  };
}

import {
  createClaimWithLetters,
  addLetterToMatter,
} from "@/app/(workspace)/claims/actions";
import { GET } from "@/app/api/documents/[id]/download/route";

function validLetterFields(form: FormData, prefix = ""): void {
  form.set(`${prefix}direction`, "INCOMING");
  form.set(`${prefix}letterTypeId`, ID.letterType);
  form.set(`${prefix}referenceNo`, "REF-1");
  form.set(`${prefix}letterDate`, "2026-01-01");
  form.set(`${prefix}receivedSentDate`, "2026-01-02");
  form.set(`${prefix}fromPartyId`, ID.partyA);
  form.set(`${prefix}toPartyId`, ID.partyB);
  form.set(`${prefix}letterSubject`, "Notice");
  form.set(`${prefix}summary`, "Notice of claim for the service road works.");
  form.set(`${prefix}statedAmountCrore`, "1.5");
}

function validCreateForm(): FormData {
  const form = new FormData();
  form.set("projectId", ID.project);
  form.set("claimTypeId", ID.claimType);
  form.set("subject", "Claim subject");
  form.set("raisedById", ID.partyA);
  form.set("raisedAgainstId", ID.partyB);
  form.set("initialClaimedAmountCrore", "12.5");
  form.set("letterCount", "1");
  validLetterFields(form, "letters.0.");
  form.set(
    "files.0",
    new File(["pdf"], "scan.pdf", { type: "application/pdf" }),
  );
  return form;
}

function validAddLetterForm(): FormData {
  const form = new FormData();
  validLetterFields(form);
  form.set("files", new File(["pdf"], "scan.pdf", { type: "application/pdf" }));
  return form;
}

function openMatter() {
  return {
    id: ID.matter,
    number: "NH48-2026-0001",
    entityId: ID.project,
    projectId: ID.project,
    claimTypeId: ID.claimType,
    statusId: ID.status,
    status: { name: "Open", category: "OPEN" },
    closedAt: null,
    version: 1,
    project: { code: "NH48" },
    entity: { code: "SPV" },
    correspondence: [{ id: ID.correspondence }],
  };
}

describe("document availability", () => {
  beforeEach(async () => {
    vi.resetAllMocks();
    mocks.settingFindMany.mockResolvedValue([]);
    const user = {
      id: "user",
      mustChangePassword: false,
      role: { key: "SUPER_ADMIN", permissions: [] },
      scopeGrants: [],
    };
    // Use the real permission helpers so the create action's new gates are
    // exercised with the same SUPER_ADMIN persona as before.
    const authz =
      await vi.importActual<typeof import("@/lib/authz")>("@/lib/authz");
    mocks.requireUser.mockResolvedValue(user);
    mocks.getCurrentUser.mockResolvedValue(user);
    mocks.can.mockReturnValue(true);
    mocks.canAny.mockImplementation(authz.canAny);
    mocks.scopeWhere.mockReturnValue({});
    mocks.projectScopeWhere.mockImplementation(authz.projectScopeWhere);
    // The old stub reported false. Actions must not consult it at all.
    mocks.scanningAvailable.mockReturnValue(false);
    mocks.transaction.mockImplementation((fn) => fn(transactionClient()));
    mocks.projectFindFirst.mockResolvedValue({
      id: ID.project,
      code: "NH48",
      entityId: ID.project,
      entity: { code: "SPV" },
    });
    mocks.statusFindFirst.mockResolvedValue({ id: ID.status });
    mocks.documentTypeFindMany.mockResolvedValue([{ id: ID.letterType }]);
    mocks.documentTypeFindFirst.mockResolvedValue({ id: ID.letterType });
    mocks.matterFindMany.mockResolvedValue([]);
    mocks.matterCreate.mockResolvedValue({ id: ID.matter });
    mocks.matterUpdate.mockResolvedValue({ count: 1 });
    mocks.correspondenceCreate.mockResolvedValue({ id: ID.correspondence });
    mocks.correspondenceReferencesCreateMany.mockResolvedValue({ count: 0 });
    mocks.correspondenceFindFirstOrThrow.mockResolvedValue({
      id: ID.correspondence,
    });
    mocks.documentCreate.mockResolvedValue({ id: "document" });
    mocks.saveUpload.mockResolvedValue({
      storagePath: "SPV/NH48/NH48-2026-0001/letter/scan.pdf",
      originalName: "scan.pdf",
      sizeBytes: BigInt(3),
      mimeType: "application/pdf",
      sha256: "abc",
      scanStatus: "CLEAN",
    });
  });

  it("creates a claim and persists the scan status without a scanning gate", async () => {
    const result = await createClaimWithLetters({}, validCreateForm());

    // The mocked redirect returns instead of throwing, so the action's result
    // is undefined; what matters is that no scanning gate short-circuited it.
    expect(result?.message ?? "").not.toMatch(/scanning/);
    expect(mocks.scanningAvailable).not.toHaveBeenCalled();
    expect(mocks.saveUpload).toHaveBeenCalledTimes(1);
    expect(mocks.documentCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        scanStatus: "CLEAN",
        originalName: "scan.pdf",
      }),
    });
    expect(mocks.logAudit).toHaveBeenCalled();
    expect(mocks.redirect).toHaveBeenCalledWith(`/claims/${ID.matter}`);
  });

  it("blocks a future letter date before any upload or write", async () => {
    mocks.settingFindMany.mockResolvedValue([
      { key: "futureDatePolicy", value: "block" },
    ]);
    const form = validCreateForm();
    form.set("letters.0.letterDate", "2099-01-01");

    const result = await createClaimWithLetters({}, form);

    expect(result.fieldErrors?.["letters.0.letterDate"]).toMatch(/future/i);
    expect(mocks.saveUpload).not.toHaveBeenCalled();
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("saves a warned future letter date and records it in the audit", async () => {
    mocks.settingFindMany.mockResolvedValue([
      { key: "futureDatePolicy", value: "warn" },
    ]);
    const form = validCreateForm();
    form.set("letters.0.letterDate", "2099-01-01");

    await createClaimWithLetters({}, form);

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
  });

  it("adds a letter and persists a PENDING status when the store omits one", async () => {
    mocks.matterFindFirst.mockResolvedValue(openMatter());
    mocks.saveUpload.mockResolvedValue({
      storagePath: "SPV/NH48/NH48-2026-0001/letter/scan2.pdf",
      originalName: "scan2.pdf",
      sizeBytes: BigInt(3),
      mimeType: "application/pdf",
      sha256: "abc",
    });

    const result = await addLetterToMatter(ID.matter, {}, validAddLetterForm());

    expect(result?.message ?? "").not.toMatch(/scanning/);
    expect(mocks.scanningAvailable).not.toHaveBeenCalled();
    expect(mocks.saveUpload).toHaveBeenCalledTimes(1);
    expect(mocks.documentCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ scanStatus: "PENDING" }),
    });
    expect(mocks.redirect).toHaveBeenCalledWith(`/claims/${ID.matter}`);
  });

  it("blocks letters on a closed matter", async () => {
    mocks.matterFindFirst.mockResolvedValueOnce({
      ...openMatter(),
      status: { name: "Closed", category: "CLOSED" },
      closedAt: new Date("2026-02-01T00:00:00.000Z"),
    });

    const result = await addLetterToMatter(ID.matter, {}, validAddLetterForm());

    expect(result.message).toMatch(/closed/i);
    expect(mocks.saveUpload).not.toHaveBeenCalled();
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("only looks up clean documents for download", async () => {
    mocks.documentFindFirst.mockResolvedValue(null);
    const response = await GET(new Request("http://localhost"), {
      params: Promise.resolve({ id: ID.matter }),
    });

    expect(response.status).toBe(404);
    expect(mocks.documentFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          scanStatus: "CLEAN",
          correspondence: { matter: {} },
        }),
      }),
    );
    expect(mocks.streamDocument).not.toHaveBeenCalled();
  });

  it("blocks downloads before the required password change", async () => {
    mocks.getCurrentUser.mockResolvedValue({ mustChangePassword: true });
    const response = await GET(new Request("http://localhost"), {
      params: Promise.resolve({ id: ID.matter }),
    });

    expect(response.status).toBe(401);
    expect(mocks.documentFindFirst).not.toHaveBeenCalled();
  });
});
