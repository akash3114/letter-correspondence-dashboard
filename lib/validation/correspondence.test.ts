import { describe, expect, it } from "vitest";
import { correspondenceSchema } from "./correspondence";
import { ALLOWED_FILE_EXTENSIONS, validateUploadFiles } from "./files";

const uploadPolicy = {
  maxFileSizeBytes: 20 * 1024 * 1024,
  maxFilesPerLetter: 10,
  maxTotalBytes: 25 * 1024 * 1024,
  allowedExtensions: [...ALLOWED_FILE_EXTENSIONS],
  futureDatePolicy: "warn" as const,
};

const validCorrespondence = {
  direction: "INCOMING",
  letterTypeId: "letter-type-1",
  referenceNo: "NHAI/COS/2026/14",
  letterDate: "2099-12-31",
  receivedSentDate: "2099-12-31",
  fromPartyId: "party-1",
  toPartyId: "party-2",
  subject: "Notice of claim",
  summary: "Notice of claim for the service road works.",
  remarks: "",
  statedAmountCrore: "",
  referencedCorrespondenceIds: ["letter-1"],
};

describe("correspondence validation", () => {
  it("accepts future letter dates because the plan says to warn, not block", () => {
    const result = correspondenceSchema.safeParse(validCorrespondence);

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.statedAmountCrore).toBeUndefined();
    }
  });

  it("requires a reference number and letter type", () => {
    const result = correspondenceSchema.safeParse({
      ...validCorrespondence,
      referenceNo: "  ",
      letterTypeId: "",
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.map((issue) => issue.path[0])).toEqual([
        "letterTypeId",
        "referenceNo",
      ]);
    }
  });

  it("requires a non-blank document summary", () => {
    const blank = correspondenceSchema.safeParse({
      ...validCorrespondence,
      summary: "   ",
    });
    const long = correspondenceSchema.safeParse({
      ...validCorrespondence,
      summary: "x".repeat(5_001),
    });

    expect(blank.success).toBe(false);
    expect(long.success).toBe(false);
    if (!blank.success) {
      expect(blank.error.issues.map((issue) => issue.path[0])).toContain(
        "summary",
      );
    }
  });

  it("converts the stated amount from crore to rupees", () => {
    const result = correspondenceSchema.parse({
      ...validCorrespondence,
      statedAmountCrore: "0.5",
    });

    expect(result.statedAmountCrore).toBe(BigInt(5_000_000));
  });

  it("rejects invalid direction, invalid dates, same parties, and duplicate references", () => {
    const result = correspondenceSchema.safeParse({
      ...validCorrespondence,
      direction: "SIDEWAYS",
      letterDate: "2026-02-31",
      toPartyId: validCorrespondence.fromPartyId,
      referencedCorrespondenceIds: ["letter-1", "letter-1"],
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.map((issue) => issue.path[0])).toEqual([
        "direction",
        "letterDate",
      ]);
    }
  });

  it("flags same from/to parties and duplicate references once fields are valid", () => {
    const result = correspondenceSchema.safeParse({
      ...validCorrespondence,
      toPartyId: validCorrespondence.fromPartyId,
      referencedCorrespondenceIds: ["letter-1", "letter-1"],
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.map((issue) => issue.path[0])).toEqual([
        "toPartyId",
        "referencedCorrespondenceIds",
      ]);
    }
  });
});

describe("upload file validation", () => {
  it("requires at least one file and ignores the empty browser placeholder", () => {
    expect(validateUploadFiles([{ name: "", size: 0 }], uploadPolicy)).toMatch(
      /at least one/,
    );
  });

  it("accepts allowed files and rejects disallowed, empty, or oversized ones", () => {
    expect(
      validateUploadFiles([{ name: "Letter.PDF", size: 1024 }], uploadPolicy),
    ).toBe(undefined);
    expect(
      validateUploadFiles([{ name: "run.exe", size: 10 }], uploadPolicy),
    ).toMatch(/not an allowed/);
    expect(
      validateUploadFiles([{ name: "a.pdf", size: 0 }], uploadPolicy),
    ).toMatch(/empty/);
    expect(
      validateUploadFiles(
        [{ name: "a.pdf", size: 21 * 1024 * 1024 }],
        uploadPolicy,
      ),
    ).toMatch(/larger than/);
    expect(
      validateUploadFiles(
        [
          { name: "a.pdf", size: 15 * 1024 * 1024 },
          { name: "b.pdf", size: 15 * 1024 * 1024 },
        ],
        uploadPolicy,
      ),
    ).toMatch(/together/);
  });
});
