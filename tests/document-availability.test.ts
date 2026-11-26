import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  getCurrentUser: vi.fn(),
  can: vi.fn(),
  findFirst: vi.fn(),
  streamDocument: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  requireUser: mocks.requireUser,
  getCurrentUser: mocks.getCurrentUser,
}));
vi.mock("@/lib/authz", () => ({
  can: mocks.can,
  scopeWhere: () => ({}),
}));
vi.mock("@/lib/db", () => ({
  db: { document: { findFirst: mocks.findFirst } },
}));
vi.mock("@/lib/storage", () => ({
  isUploadScanningAvailable: () => false,
  streamDocument: mocks.streamDocument,
  saveUpload: vi.fn(),
  discardUpload: vi.fn(),
}));

import {
  createClaimWithLetters,
  addLetterToMatter,
} from "@/app/(workspace)/claims/actions";
import { GET } from "@/app/api/documents/[id]/download/route";

describe("document availability", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    const user = { id: "user", mustChangePassword: false };
    mocks.requireUser.mockResolvedValue(user);
    mocks.getCurrentUser.mockResolvedValue(user);
    mocks.can.mockReturnValue(true);
  });

  it("blocks claim and letter creation while upload scanning is unavailable", async () => {
    expect((await createClaimWithLetters({}, new FormData())).message).toMatch(
      /scanning/,
    );
    expect(
      (await addLetterToMatter("anything", {}, new FormData())).message,
    ).toMatch(/scanning/);
  });

  it("only looks up clean documents for download", async () => {
    mocks.findFirst.mockResolvedValue(null);
    const response = await GET(new Request("http://localhost"), {
      params: Promise.resolve({ id: "123e4567-e89b-42d3-a456-426614174000" }),
    });
    expect(response.status).toBe(404);
    expect(mocks.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ scanStatus: "CLEAN" }),
      }),
    );
    expect(mocks.streamDocument).not.toHaveBeenCalled();
  });

  it("blocks downloads before the required password change", async () => {
    mocks.getCurrentUser.mockResolvedValue({ mustChangePassword: true });
    const response = await GET(new Request("http://localhost"), {
      params: Promise.resolve({ id: "123e4567-e89b-42d3-a456-426614174000" }),
    });
    expect(response.status).toBe(401);
    expect(mocks.findFirst).not.toHaveBeenCalled();
  });
});
