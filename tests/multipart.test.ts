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

import { EICAR_TEST_STRING } from "@/lib/clamav";
import {
  parseMultipartStream,
  type MultipartLimits,
} from "@/lib/uploads/multipart";
import { createUploadPolicy } from "@/lib/uploads/policy";
import {
  commitStagedUpload,
  stageFile,
  stageUploadPart,
  type StagedUpload,
  type UploadMeta,
} from "@/lib/uploads/staging";

const BOUNDARY = "----lettersTestBoundary7MA4YWxkTrZu0gW";

const LIMITS: MultipartLimits = {
  maxFileBytes: 64,
  maxTotalFileBytes: 640,
  maxFiles: 10,
  maxFieldBytes: 64,
  maxHeaderBytes: 4096,
};

type TestPart =
  | { type: "field"; name: string; value: string | Buffer }
  | {
      type: "file";
      name: string;
      filename: string;
      contentType?: string;
      data: Buffer;
    };

function quoteHeaderValue(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function multipartBody(
  parts: readonly TestPart[],
  options: { boundary?: string; preamble?: string } = {},
): Buffer {
  const boundary = options.boundary ?? BOUNDARY;
  const chunks: Buffer[] = [];

  if (options.preamble) chunks.push(Buffer.from(options.preamble, "utf8"));

  for (const part of parts) {
    chunks.push(Buffer.from(`--${boundary}\r\n`, "latin1"));
    const disposition =
      part.type === "file"
        ? `Content-Disposition: form-data; name="${quoteHeaderValue(part.name)}"; filename="${quoteHeaderValue(part.filename)}"\r\n`
        : `Content-Disposition: form-data; name="${quoteHeaderValue(part.name)}"\r\n`;
    chunks.push(Buffer.from(disposition, "utf8"));
    if (part.type === "file" && part.contentType) {
      chunks.push(
        Buffer.from(`Content-Type: ${part.contentType}\r\n`, "latin1"),
      );
    }
    chunks.push(Buffer.from("\r\n", "latin1"));
    if (part.type === "field") {
      chunks.push(
        Buffer.isBuffer(part.value)
          ? part.value
          : Buffer.from(part.value, "utf8"),
      );
    } else {
      chunks.push(part.data);
    }
    chunks.push(Buffer.from("\r\n", "latin1"));
  }

  chunks.push(Buffer.from(`--${boundary}--\r\n`, "latin1"));
  return Buffer.concat(chunks);
}

function bodyStream(
  body: Buffer,
  chunkSize = body.length,
  onPull?: () => void,
): ReadableStream<Uint8Array> {
  let offset = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      onPull?.();
      if (offset >= body.length) {
        controller.close();
        return;
      }
      const end = Math.min(offset + chunkSize, body.length);
      controller.enqueue(body.subarray(offset, end));
      offset = end;
    },
  });
}

function contentType(boundary = BOUNDARY): string {
  return `multipart/form-data; boundary=${boundary}`;
}

async function readAll(stream: ReadableStream<Uint8Array>): Promise<Buffer> {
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

async function collectParts(
  body: Buffer,
  limits: MultipartLimits = LIMITS,
  chunkSize = body.length,
): Promise<
  Array<
    | { type: "field"; name: string; value: string }
    | {
        type: "file";
        name: string;
        filename: string;
        contentType?: string;
        bytes: Buffer;
      }
  >
> {
  const collected: Array<
    | { type: "field"; name: string; value: string }
    | {
        type: "file";
        name: string;
        filename: string;
        contentType?: string;
        bytes: Buffer;
      }
  > = [];

  for await (const part of parseMultipartStream(
    bodyStream(body, chunkSize),
    contentType(),
    limits,
  )) {
    if (part.type === "field") {
      collected.push({ type: "field", name: part.name, value: part.value });
    } else {
      collected.push({
        type: "file",
        name: part.name,
        filename: part.filename,
        contentType: part.contentType,
        bytes: await readAll(part.stream),
      });
    }
  }

  return collected;
}

describe("parseMultipartStream framing", () => {
  it("parses fields and files when every byte arrives in its own chunk", async () => {
    const fileBytes = Buffer.from("%PDF-1.4\n%%EOF\n", "latin1");
    const body = multipartBody(
      [
        { type: "field", name: "title", value: "Hello letter" },
        {
          type: "file",
          name: "letter",
          filename: "letter.pdf",
          contentType: "application/pdf",
          data: fileBytes,
        },
      ],
      { preamble: "This is a preamble that must be ignored.\r\n" },
    );

    const parts = await collectParts(body, LIMITS, 1);

    expect(parts).toEqual([
      { type: "field", name: "title", value: "Hello letter" },
      {
        type: "file",
        name: "letter",
        filename: "letter.pdf",
        contentType: "application/pdf",
        bytes: fileBytes,
      },
    ]);
  });

  it("parses quoted filenames with semicolons and escaped quotes", async () => {
    const body = multipartBody([
      {
        type: "file",
        name: "document",
        filename: 'quarterly "final"; v2.pdf',
        data: Buffer.from("payload", "latin1"),
      },
    ]);

    const parts = await collectParts(body);

    expect(parts[0]).toMatchObject({
      type: "file",
      filename: 'quarterly "final"; v2.pdf',
    });
  });

  it("parses an RFC 5987 filename* part as a file rather than a field", async () => {
    const body = Buffer.concat([
      Buffer.from(
        `--${BOUNDARY}\r\nContent-Disposition: form-data; name="document"; filename*=UTF-8''r%C3%A9sum%C3%A9.pdf\r\n\r\npayload\r\n`,
        "latin1",
      ),
      Buffer.from(`--${BOUNDARY}--\r\n`, "latin1"),
    ]);

    const parts = await collectParts(body);

    expect(parts[0]).toMatchObject({
      type: "file",
      filename: "résumé.pdf",
      bytes: Buffer.from("payload", "latin1"),
    });
  });

  it("prefers a valid filename* over a plain filename", async () => {
    const body = Buffer.concat([
      Buffer.from(
        `--${BOUNDARY}\r\nContent-Disposition: form-data; name="document"; filename="fallback.pdf"; filename*=UTF-8''r%C3%A9sum%C3%A9.pdf\r\n\r\npayload\r\n`,
        "latin1",
      ),
      Buffer.from(`--${BOUNDARY}--\r\n`, "latin1"),
    ]);

    const parts = await collectParts(body);

    expect(parts[0]).toMatchObject({ type: "file", filename: "résumé.pdf" });
  });

  it("rejects a malformed filename* value", async () => {
    const body = Buffer.concat([
      Buffer.from(
        `--${BOUNDARY}\r\nContent-Disposition: form-data; name="document"; filename*=UTF-8''bad%ZZ.pdf\r\n\r\npayload\r\n`,
        "latin1",
      ),
      Buffer.from(`--${BOUNDARY}--\r\n`, "latin1"),
    ]);

    await expect(collectParts(body)).rejects.toThrow(/filename\*/i);
  });

  it("strips client path prefixes from uploaded filenames", async () => {
    const body = multipartBody([
      {
        type: "file",
        name: "document",
        filename: "C:\\Users\\someone\\letter.pdf",
        data: Buffer.from("payload", "latin1"),
      },
    ]);

    const parts = await collectParts(body);

    expect(parts[0]).toMatchObject({ type: "file", filename: "letter.pdf" });
  });

  it("keeps boundary-looking bytes inside a file when they are not a real delimiter", async () => {
    const content = Buffer.from(
      `prefix--${BOUNDARY}middle\r\n--${BOUNDARY}not-a-delimiter\r\nsuffix`,
      "latin1",
    );
    const body = multipartBody([
      { type: "file", name: "document", filename: "letter.pdf", data: content },
    ]);

    const parts = await collectParts(
      body,
      {
        ...LIMITS,
        maxFileBytes: content.length,
        maxTotalFileBytes: content.length * 10,
      },
      3,
    );

    expect(parts[0]).toMatchObject({ type: "file" });
    expect((parts[0] as { bytes: Buffer }).bytes).toEqual(content);
  });

  it("parses the same body correctly for every possible chunk size", async () => {
    const content = Buffer.from(
      `prefix--${BOUNDARY}middle\r\n--${BOUNDARY}not-a-delimiter\r\nsuffix`,
      "latin1",
    );
    const body = multipartBody(
      [
        { type: "field", name: "title", value: "Hello letter" },
        {
          type: "file",
          name: "letter",
          filename: "letter.pdf",
          contentType: "application/pdf",
          data: content,
        },
      ],
      { preamble: "preamble\r\n" },
    );
    const limits = {
      ...LIMITS,
      maxFileBytes: content.length,
      maxTotalFileBytes: content.length * 10,
    };

    for (let chunkSize = 1; chunkSize <= body.length; chunkSize += 1) {
      const parts = await collectParts(body, limits, chunkSize);
      expect(parts).toEqual([
        { type: "field", name: "title", value: "Hello letter" },
        {
          type: "file",
          name: "letter",
          filename: "letter.pdf",
          contentType: "application/pdf",
          bytes: content,
        },
      ]);
    }
  });

  it("accepts a closing boundary at EOF without a trailing CRLF", async () => {
    const body = multipartBody([
      { type: "field", name: "note", value: "value" },
    ]);
    const withoutTrailingCrlf = body.subarray(0, body.length - 2);

    await expect(collectParts(withoutTrailingCrlf)).resolves.toEqual([
      { type: "field", name: "note", value: "value" },
    ]);
  });

  it("rejects excessive padding after a boundary instead of buffering it", async () => {
    const body = Buffer.from(
      `--${BOUNDARY}${" ".repeat(1024)}\r\n\r\n--${BOUNDARY}--\r\n`,
      "latin1",
    );
    const stream = parseMultipartStream(
      bodyStream(body, 64),
      contentType(),
      LIMITS,
    );

    await expect(stream.next()).rejects.toThrow(/padding/i);
  });

  it("ignores a boundary-looking preamble token with an invalid suffix", async () => {
    const valid = multipartBody([
      { type: "field", name: "note", value: "value" },
    ]);
    const body = Buffer.concat([
      Buffer.from(`--${BOUNDARY}X not a real boundary\r\n`, "latin1"),
      valid,
    ]);

    await expect(collectParts(body)).resolves.toEqual([
      { type: "field", name: "note", value: "value" },
    ]);
  });

  it("continues parsing a field after a file part", async () => {
    const body = multipartBody([
      {
        type: "file",
        name: "letter",
        filename: "letter.pdf",
        data: Buffer.from("%PDF-1.4\n%%EOF\n", "latin1"),
      },
      { type: "field", name: "note", value: "after the file" },
    ]);

    const parts = await collectParts(body, LIMITS, 5);

    expect(parts).toMatchObject([
      { type: "file", filename: "letter.pdf" },
      { type: "field", name: "note", value: "after the file" },
    ]);
  });

  it("rejects an oversized adversarial preamble instead of buffering it", async () => {
    const tokenLine = Buffer.from(`\n--${BOUNDARY}X`, "latin1");
    const body = Buffer.concat(Array.from({ length: 2048 }, () => tokenLine));

    await expect(
      collectParts(body, { ...LIMITS, maxHeaderBytes: 1024 }, 32),
    ).rejects.toThrow(/preamble.*larger/i);
  });

  it("rejects a body whose final boundary is missing", async () => {
    const body = Buffer.from(
      `--${BOUNDARY}\r\nContent-Disposition: form-data; name="document"; filename="letter.pdf"\r\n\r\npayload`,
      "latin1",
    );

    await expect(
      (async () => {
        for await (const part of parseMultipartStream(
          bodyStream(body, 5),
          contentType(),
          LIMITS,
        )) {
          if (part.type === "file") await readAll(part.stream);
        }
      })(),
    ).rejects.toThrow(/missing final boundary|final boundary/i);
  });

  it("rejects a malformed part header", async () => {
    const body = Buffer.concat([
      Buffer.from(`--${BOUNDARY}\r\n`, "latin1"),
      Buffer.from(
        'Content-Disposition: form-data; name="document"\r\n',
        "latin1",
      ),
      Buffer.from("Broken-Header-Without-Colon\r\n\r\n", "latin1"),
      Buffer.from("payload\r\n", "latin1"),
      Buffer.from(`--${BOUNDARY}--\r\n`, "latin1"),
    ]);

    await expect(collectParts(body)).rejects.toThrow(/malformed.*header/i);
  });

  it("rejects a part without a Content-Disposition header", async () => {
    const body = Buffer.concat([
      Buffer.from(`--${BOUNDARY}\r\n`, "latin1"),
      Buffer.from("Content-Type: text/plain\r\n\r\n", "latin1"),
      Buffer.from("payload\r\n", "latin1"),
      Buffer.from(`--${BOUNDARY}--\r\n`, "latin1"),
    ]);

    await expect(collectParts(body)).rejects.toThrow(
      /content-disposition|disposition/i,
    );
  });

  it("rejects a content type without a multipart boundary", async () => {
    await expect(collectParts(Buffer.from("anything"), LIMITS)).rejects.toThrow(
      /boundary/i,
    );
  });

  it("does not read file content before the consumer asks for it", async () => {
    const content = Buffer.alloc(1024, 0x41);
    const body = multipartBody([
      { type: "file", name: "document", filename: "letter.pdf", data: content },
    ]);
    const headerEnd =
      body.indexOf(Buffer.from("\r\n\r\n", "latin1")) +
      Buffer.byteLength("\r\n\r\n");
    expect(headerEnd).toBeGreaterThan(0);

    let pulls = 0;
    let bytesPulled = 0;
    const stream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          pulls += 1;
          if (bytesPulled >= body.length) {
            controller.close();
            return;
          }
          const end = bytesPulled === 0 ? headerEnd : body.length;
          controller.enqueue(body.subarray(bytesPulled, end));
          bytesPulled = end;
        },
      },
      { highWaterMark: 0 },
    );
    const iterator = parseMultipartStream(stream, contentType(), LIMITS);

    const first = await iterator.next();
    // Give a prefetching implementation a chance to run; this one must not.
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(first.done).toBe(false);
    expect(first.value?.type).toBe("file");
    expect(pulls).toBe(1);
    expect(bytesPulled).toBe(headerEnd);

    await iterator.return?.();
  });
});

describe("parseMultipartStream limits", () => {
  it("accepts a field exactly at the field limit and rejects one byte more", async () => {
    const field = "12345678";
    const exact = multipartBody([
      { type: "field", name: "note", value: field },
    ]);
    const over = multipartBody([
      { type: "field", name: "note", value: `${field}9` },
    ]);

    await expect(
      collectParts(exact, { ...LIMITS, maxFieldBytes: field.length }),
    ).resolves.toEqual([{ type: "field", name: "note", value: field }]);

    await expect(
      collectParts(over, { ...LIMITS, maxFieldBytes: field.length }),
    ).rejects.toThrow(/field.*(larger|exceed|limit)/i);
  });

  it("accepts a file exactly at the per-file limit and rejects one byte more", async () => {
    const exact = Buffer.alloc(8, 0x41);
    const over = Buffer.alloc(9, 0x41);
    const limits = {
      ...LIMITS,
      maxFileBytes: exact.length,
      maxTotalFileBytes: exact.length * 10,
    };

    await expect(
      collectParts(
        multipartBody([
          { type: "file", name: "document", filename: "a.pdf", data: exact },
        ]),
        limits,
      ),
    ).resolves.toMatchObject([{ type: "file", bytes: exact }]);

    await expect(
      collectParts(
        multipartBody([
          { type: "file", name: "document", filename: "a.pdf", data: over },
        ]),
        limits,
      ),
    ).rejects.toThrow(/larger than|exceed/i);
  });

  it("measures the total from file bytes, not multipart overhead", async () => {
    const perFile = 8;
    const limits = {
      ...LIMITS,
      maxFileBytes: perFile,
      maxTotalFileBytes: perFile * 10,
      maxFiles: 11,
    };
    const ten = Array.from({ length: 10 }, (_, index) => ({
      type: "file" as const,
      name: "document",
      filename: `${index}.pdf`,
      data: Buffer.alloc(perFile, 0x41 + index),
    }));

    await expect(
      collectParts(multipartBody(ten), limits),
    ).resolves.toHaveLength(10);

    await expect(
      collectParts(
        multipartBody([
          ...ten,
          {
            type: "file",
            name: "document",
            filename: "extra.pdf",
            data: Buffer.alloc(1, 0x41),
          },
        ]),
        limits,
      ),
    ).rejects.toThrow(/together|total|larger than/i);
  });

  it("accepts exactly the maximum file count and rejects one more", async () => {
    const one = (index: number) => ({
      type: "file" as const,
      name: "document",
      filename: `${index}.pdf`,
      data: Buffer.from("x", "latin1"),
    });
    const limits = { ...LIMITS, maxFiles: 2 };

    await expect(
      collectParts(multipartBody([one(0), one(1)]), limits),
    ).resolves.toHaveLength(2);

    await expect(
      collectParts(multipartBody([one(0), one(1), one(2)]), limits),
    ).rejects.toThrow(/at most 2/i);
  });

  it("rejects oversized part headers before buffering them without bound", async () => {
    const body = multipartBody([
      { type: "field", name: "note", value: "value" },
    ]);

    await expect(
      collectParts(body, { ...LIMITS, maxHeaderBytes: 40 }),
    ).rejects.toThrow(/header.*(larger|exceed|limit)/i);
  });
});

const PDF_BYTES = Buffer.from(
  "%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n",
  "latin1",
);
const META: UploadMeta = {
  entityCode: "SPV",
  projectCode: "NH48",
  matterNumber: "NH48-2026-0007",
  matterId: "123e4567-e89b-42d3-a456-426614174000",
  correspondenceId: "corr-1",
  documentId: "doc-1",
};

let storageRoot: string;
let documentsRoot: string;
let stagingRoot: string;
let quarantineRoot: string;

beforeEach(async () => {
  storageRoot = await mkdtemp(path.join(tmpdir(), "letters-multipart-"));
  documentsRoot = path.join(storageRoot, "documents");
  stagingRoot = path.join(storageRoot, "staging");
  quarantineRoot = path.join(storageRoot, "quarantine");
  await mkdir(documentsRoot, { recursive: true });
  await mkdir(stagingRoot, { recursive: true });
  await writeFile(path.join(documentsRoot, ".healthcheck"), "");

  vi.stubEnv("DOCUMENTS_ROOT", documentsRoot);
  vi.stubEnv("STAGING_ROOT", stagingRoot);
  vi.stubEnv("QUARANTINE_ROOT", quarantineRoot);
  vi.stubEnv("CLAMAV_HOST", "");
  vi.stubEnv("NODE_ENV", "test");
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(storageRoot, { recursive: true, force: true });
});

function uploadPolicy(maxFileSizeBytes = 1024) {
  return createUploadPolicy({
    maxFileSizeBytes,
    allowedFileExtensions: ["pdf"],
    futureDatePolicy: "warn",
  });
}

function parserLimits(
  policy: ReturnType<typeof uploadPolicy>,
  overrides: Partial<MultipartLimits> = {},
): MultipartLimits {
  return {
    ...LIMITS,
    maxFileBytes: policy.maxFileSizeBytes,
    maxTotalFileBytes: policy.maxTotalBytes,
    maxFieldBytes: 256,
    maxHeaderBytes: 4096,
    ...overrides,
  };
}

async function stageFirstFile(
  body: Buffer,
  policy: ReturnType<typeof uploadPolicy>,
  limits: MultipartLimits = parserLimits(policy),
): Promise<StagedUpload> {
  let staged: StagedUpload | undefined;

  for await (const part of parseMultipartStream(
    bodyStream(body, 7),
    contentType(),
    limits,
  )) {
    if (part.type === "file") {
      staged = await stageUploadPart(part, policy);
    }
  }

  if (!staged) throw new Error("test body did not contain a file part.");
  return staged;
}

describe("staged uploads", () => {
  it("stages a multipart file with its hash and then promotes a clean upload", async () => {
    const policy = uploadPolicy();
    const body = multipartBody([
      { type: "field", name: "title", value: "Hello" },
      {
        type: "file",
        name: "letter",
        filename: "letter.pdf",
        contentType: "application/pdf",
        data: PDF_BYTES,
      },
    ]);

    const staged = await stageFirstFile(body, policy);

    expect(existsSync(staged.tempPath)).toBe(true);
    expect(Object.keys(staged).sort()).toEqual([
      "originalName",
      "sha256",
      "sizeBytes",
      "tempPath",
    ]);
    expect(staged).toMatchObject({
      originalName: "letter.pdf",
      sizeBytes: PDF_BYTES.length,
      sha256: createHash("sha256").update(PDF_BYTES).digest("hex"),
    });
    expect((await readdir(stagingRoot)).length).toBe(1);

    const saved = await commitStagedUpload(staged, META);

    expect(saved).toMatchObject({
      storagePath: "SPV/NH48/NH48-2026-0007/corr-1/doc-1_letter.pdf",
      storageProvider: "LOCAL",
      storageKey: "SPV/NH48/NH48-2026-0007/corr-1/doc-1_letter.pdf",
      originalName: "letter.pdf",
      sizeBytes: BigInt(PDF_BYTES.length),
      mimeType: "application/pdf",
      sha256: staged.sha256,
      scanStatus: "CLEAN",
    });
    expect(await readFile(path.join(documentsRoot, saved.storagePath))).toEqual(
      PDF_BYTES,
    );
    expect(await readdir(stagingRoot)).toEqual([]);
  });

  it("rejects a disallowed extension before creating a staging file", async () => {
    const policy = uploadPolicy();
    const body = multipartBody([
      {
        type: "file",
        name: "letter",
        filename: "script.exe",
        data: Buffer.from("payload", "latin1"),
      },
    ]);

    await expect(stageFirstFile(body, policy)).rejects.toThrow(
      /not an allowed file type/i,
    );
    expect(await readdir(stagingRoot)).toEqual([]);
  });

  it("aborts at one byte over the per-file limit and removes the partial staging file", async () => {
    const policy = uploadPolicy(8);
    const body = multipartBody([
      {
        type: "file",
        name: "letter",
        filename: "letter.pdf",
        data: Buffer.alloc(9, 0x41),
      },
    ]);

    await expect(
      stageFirstFile(
        body,
        policy,
        parserLimits(policy, {
          maxFileBytes: 64,
          maxTotalFileBytes: 640,
        }),
      ),
    ).rejects.toThrow(/larger than/);
    expect(await readdir(stagingRoot)).toEqual([]);
  });

  it("quarantines an infected staged file and removes the staging file", async () => {
    const policy = uploadPolicy();
    const infected = Buffer.concat([
      PDF_BYTES,
      Buffer.from(EICAR_TEST_STRING, "latin1"),
    ]);
    const body = multipartBody([
      {
        type: "file",
        name: "letter",
        filename: "virus.pdf",
        data: infected,
      },
    ]);

    const staged = await stageFirstFile(body, policy);
    const saved = await commitStagedUpload(staged, META);

    expect(saved.scanStatus).toBe("INFECTED");
    expect(saved.storageProvider).toBe("LOCAL");
    expect(saved.storageKey).toBeUndefined();
    expect(saved.storagePath).toMatch(/^\.quarantine\//);
    expect(
      await readFile(
        path.join(
          quarantineRoot,
          saved.storagePath.slice(".quarantine/".length),
        ),
      ),
    ).toEqual(infected);
    expect(existsSync(path.join(documentsRoot, "SPV"))).toBe(false);
    expect(existsSync(path.join(documentsRoot, ".quarantine"))).toBe(false);
    expect(await readdir(stagingRoot)).toEqual([]);
  });

  it("rejects a content/extension mismatch and removes the staging file", async () => {
    const policy = uploadPolicy();
    const body = multipartBody([
      {
        type: "file",
        name: "letter",
        filename: "letter.pdf",
        data: Buffer.from("this is not a pdf", "latin1"),
      },
    ]);

    const staged = await stageFirstFile(body, policy);

    await expect(commitStagedUpload(staged, META)).rejects.toThrow(
      /does not match/i,
    );
    expect(await readdir(stagingRoot)).toEqual([]);
    expect(existsSync(path.join(documentsRoot, "SPV"))).toBe(false);
  });

  it("verifies the staged hash before promoting and cleans up on tampering", async () => {
    const policy = uploadPolicy();
    const body = multipartBody([
      {
        type: "file",
        name: "letter",
        filename: "letter.pdf",
        data: PDF_BYTES,
      },
    ]);

    const staged = await stageFirstFile(body, policy);
    const tampered = Buffer.from(PDF_BYTES);
    tampered[tampered.length - 2] ^= 0x01;
    await writeFile(staged.tempPath, tampered);

    await expect(commitStagedUpload(staged, META)).rejects.toThrow(
      /hash|verification/i,
    );
    expect(await readdir(stagingRoot)).toEqual([]);
    expect(existsSync(path.join(documentsRoot, "SPV"))).toBe(false);
  });

  it("keeps the File-based stageFile compatibility path", async () => {
    const policy = uploadPolicy();
    const staged = await stageFile(
      new File([PDF_BYTES], "letter.pdf", { type: "application/pdf" }),
      policy,
    );

    expect(staged).toMatchObject({
      originalName: "letter.pdf",
      sizeBytes: PDF_BYTES.length,
      sha256: createHash("sha256").update(PDF_BYTES).digest("hex"),
    });

    const saved = await commitStagedUpload(staged, META);
    expect(saved.scanStatus).toBe("CLEAN");
    expect(await readdir(stagingRoot)).toEqual([]);
  });
});
