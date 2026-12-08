import { Buffer } from "node:buffer";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getSystemSettings: vi.fn() }));

vi.mock("@/lib/settings", () => ({
  getSystemSettings: mocks.getSystemSettings,
}));

import { getScanMode, scanStagedFile } from "@/lib/clamav";
import {
  DEFAULT_ALLOWED_FILE_EXTENSIONS,
  createUploadPolicy,
  getUploadPolicy,
  normalizeAllowedExtensions,
} from "@/lib/uploads/policy";
import { detectMimeType, validateUploadFiles } from "@/lib/validation/files";

const PDF_BYTES = Buffer.from(
  "%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n",
  "latin1",
);

function fakeZip(entry: string): Buffer {
  return Buffer.concat([
    Buffer.from("PK\x03\x04", "latin1"),
    Buffer.from(entry, "latin1"),
    Buffer.from("content", "latin1"),
    Buffer.from("PK\x01\x02", "latin1"),
    Buffer.from(entry, "latin1"),
  ]);
}

const policy = {
  maxFileSizeBytes: 1000,
  maxFilesPerLetter: 10,
  maxTotalBytes: 10_000,
  allowedExtensions: [".pdf"],
  futureDatePolicy: "warn" as const,
};

describe("runtime upload policy", () => {
  beforeEach(() => {
    mocks.getSystemSettings.mockReset();
  });

  it("derives the policy from the runtime system settings", async () => {
    mocks.getSystemSettings.mockResolvedValue({
      sessionIdleTimeoutSeconds: 1800,
      loginFailureThreshold: 5,
      loginLockoutSeconds: 900,
      maxFileSizeBytes: 50 * 1024 * 1024,
      allowedFileExtensions: ["PDF", ".Docx", "jpg"],
      futureDatePolicy: "block",
    });

    const result = await getUploadPolicy();

    expect(result).toEqual({
      maxFileSizeBytes: 50 * 1024 * 1024,
      maxFilesPerLetter: 10,
      maxTotalBytes: 10 * 50 * 1024 * 1024,
      allowedExtensions: [".pdf", ".docx", ".jpg"],
      futureDatePolicy: "block",
    });
    expect(mocks.getSystemSettings).toHaveBeenCalledOnce();
  });

  it("uses the broad default allowlist and normalizes extensions", () => {
    expect([...DEFAULT_ALLOWED_FILE_EXTENSIONS]).toEqual([
      "pdf",
      "doc",
      "docx",
      "xls",
      "xlsx",
      "jpg",
      "jpeg",
      "png",
      "msg",
      "eml",
    ]);
    expect(
      normalizeAllowedExtensions(["PDF", " .Docx ", "jpg", ".JPG", "pdf"]),
    ).toEqual([".pdf", ".docx", ".jpg"]);

    expect(
      createUploadPolicy({
        maxFileSizeBytes: 1024,
        allowedFileExtensions: ["PDF"],
        futureDatePolicy: "warn",
      }),
    ).toEqual({
      maxFileSizeBytes: 1024,
      maxFilesPerLetter: 10,
      maxTotalBytes: 10_240,
      allowedExtensions: [".pdf"],
      futureDatePolicy: "warn",
    });
  });
});

describe("upload limits", () => {
  it("accepts a file exactly at the per-file limit and rejects one byte over", () => {
    expect(
      validateUploadFiles([{ name: "a.pdf", size: 1000 }], policy),
    ).toBeUndefined();
    expect(
      validateUploadFiles([{ name: "a.pdf", size: 1001 }], policy),
    ).toMatch(/larger than/);
  });

  it("accepts exactly the maximum file count and rejects one more", () => {
    const ten = Array.from({ length: 10 }, (_, index) => ({
      name: `${index}.pdf`,
      size: 1,
    }));

    expect(validateUploadFiles(ten, policy)).toBeUndefined();
    expect(
      validateUploadFiles([...ten, { name: "ten.pdf", size: 1 }], policy),
    ).toMatch(/at most 10/);
  });

  it("accepts the total exactly at the total limit and rejects one byte over", () => {
    const totalPolicy = { ...policy, maxTotalBytes: 5000 };
    const five = Array.from({ length: 5 }, (_, index) => ({
      name: `${index}.pdf`,
      size: 1000,
    }));

    expect(validateUploadFiles(five, totalPolicy)).toBeUndefined();
    expect(
      validateUploadFiles([...five, { name: "one.pdf", size: 1 }], totalPolicy),
    ).toMatch(/together/);
  });

  it("derives the total from ten files at the per-file limit", () => {
    const defaultPolicy = createUploadPolicy({
      maxFileSizeBytes: 1000,
      allowedFileExtensions: ["pdf"],
      futureDatePolicy: "warn",
    });
    const ten = Array.from({ length: 10 }, (_, index) => ({
      name: `${index}.pdf`,
      size: 1000,
    }));

    expect(defaultPolicy.maxTotalBytes).toBe(10_000);
    expect(validateUploadFiles(ten, defaultPolicy)).toBeUndefined();
  });
});

describe("extension policy", () => {
  it("normalizes case and leading dots before validating", () => {
    expect(
      validateUploadFiles([{ name: "Letter.PDF", size: 1 }], policy),
    ).toBeUndefined();
    expect(validateUploadFiles([{ name: "run.exe", size: 1 }], policy)).toMatch(
      /not an allowed/,
    );
    expect(
      validateUploadFiles([{ name: "letter.PDF", size: 1 }], {
        ...policy,
        allowedExtensions: ["pdf"],
      }),
    ).toBeUndefined();
  });

  it("enforces the supplied allowlist when detecting MIME types", () => {
    expect(detectMimeType("a.pdf", PDF_BYTES, Buffer.alloc(0), [".pdf"])).toBe(
      "application/pdf",
    );
    expect(() =>
      detectMimeType("a.pdf", PDF_BYTES, Buffer.alloc(0), ["docx"]),
    ).toThrow(/not an allowed/);
    expect(
      detectMimeType("a.docx", fakeZip("word/document.xml"), Buffer.alloc(0), [
        "docx",
      ]),
    ).toMatch(/wordprocessingml/);
  });
});

describe("production scanner fail-closed", () => {
  let root: string | undefined;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "letters-policy-scan-"));
    await writeFile(
      path.join(root, "clean.pdf"),
      Buffer.from("%PDF-1.4\n%%EOF\n", "latin1"),
    );
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    if (root) await rm(root, { recursive: true, force: true });
    root = undefined;
  });

  it.each(["development", "test"])(
    "allows the local signature fallback in %s",
    async (nodeEnv) => {
      vi.stubEnv("NODE_ENV", nodeEnv);
      vi.stubEnv("CLAMAV_HOST", "");

      expect(getScanMode()).toBe("local-signature");
      await expect(
        scanStagedFile(path.join(root!, "clean.pdf")),
      ).resolves.toEqual({ verdict: "CLEAN", mode: "local-signature" });
    },
  );

  it("fails closed when production has no CLAMAV_HOST", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("CLAMAV_HOST", "");

    expect(() => getScanMode()).toThrow(/CLAMAV_HOST/);
    await expect(scanStagedFile(path.join(root!, "clean.pdf"))).rejects.toThrow(
      /CLAMAV_HOST|scanning/i,
    );
  });
});
