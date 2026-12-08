import { Buffer } from "node:buffer";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";

import {
  EICAR_TEST_STRING,
  containsEicar,
  getScanMode,
  parseClamdResponse,
  resolveClamdOptions,
  scanFileWithClamd,
  scanFileWithLocalSignatures,
} from "@/lib/clamav";

describe("parseClamdResponse", () => {
  test("parses a clean verdict with a NUL terminator", () => {
    expect(parseClamdResponse("stream: OK\0")).toEqual({ verdict: "CLEAN" });
  });

  test("parses an infection and keeps the signature name", () => {
    expect(
      parseClamdResponse("stream: EICAR-Test-File (test) FOUND\0"),
    ).toEqual({ verdict: "INFECTED", signature: "EICAR-Test-File (test)" });
  });

  test("prefers a FOUND line over an OK line", () => {
    expect(
      parseClamdResponse("stream: OK\nstream: Win.Test.EICAR FOUND\n"),
    ).toEqual({
      verdict: "INFECTED",
      signature: "Win.Test.EICAR",
    });
  });

  test("treats errors, garbage and empty responses as FAILED", () => {
    expect(parseClamdResponse("stream: ERROR\0")).toMatchObject({
      verdict: "FAILED",
    });
    expect(
      parseClamdResponse("INSTREAM size limit exceeded. ERROR\0"),
    ).toMatchObject({
      verdict: "FAILED",
    });
    expect(parseClamdResponse("")).toMatchObject({ verdict: "FAILED" });
    expect(parseClamdResponse("nonsense")).toMatchObject({ verdict: "FAILED" });
  });
});

describe("local signature fallback", () => {
  let root: string | undefined;

  afterEach(async () => {
    if (root) await rm(root, { recursive: true, force: true });
    root = undefined;
  });

  test("detects the standard EICAR string", () => {
    expect(containsEicar(Buffer.from(EICAR_TEST_STRING, "latin1"))).toBe(true);
    expect(containsEicar(Buffer.from("ordinary letter content"))).toBe(false);
  });

  test("marks EICAR files INFECTED and ordinary files CLEAN", async () => {
    root = await mkdtemp(path.join(tmpdir(), "letters-clamav-"));
    const infected = path.join(root, "eicar.pdf");
    const clean = path.join(root, "letter.pdf");

    await writeFile(
      infected,
      Buffer.concat([
        Buffer.from("%PDF-1.4\n", "latin1"),
        Buffer.from(EICAR_TEST_STRING, "latin1"),
      ]),
    );
    await writeFile(clean, Buffer.from("%PDF-1.4\n%%EOF\n", "latin1"));

    await expect(scanFileWithLocalSignatures(infected)).resolves.toEqual({
      verdict: "INFECTED",
      signature: "EICAR-Test-File",
      mode: "local-signature",
    });
    await expect(scanFileWithLocalSignatures(clean)).resolves.toEqual({
      verdict: "CLEAN",
      mode: "local-signature",
    });
  });

  test("uses the fallback only when CLAMAV_HOST is unset", () => {
    vi.stubEnv("CLAMAV_HOST", "");
    expect(getScanMode()).toBe("local-signature");
    expect(resolveClamdOptions({ host: "scanner", port: 3310 }).host).toBe(
      "scanner",
    );
    vi.unstubAllEnvs();
  });
});

describe("clamd INSTREAM protocol", () => {
  let server: Server | undefined;
  let root: string | undefined;

  afterEach(async () => {
    server?.close();
    server = undefined;
    if (root) await rm(root, { recursive: true, force: true });
    root = undefined;
  });

  async function listen(reply: (payload: Buffer) => string): Promise<number> {
    server = createServer((socket) => {
      let buffer = Buffer.alloc(0);
      let payload = Buffer.alloc(0);
      let commandRead = false;

      socket.on("data", (chunk) => {
        buffer = Buffer.concat([buffer, chunk]);
        if (!commandRead) {
          const nul = buffer.indexOf(0);
          if (nul === -1) return;
          if (buffer.subarray(0, nul).toString("utf8") !== "zINSTREAM") {
            socket.end("UNKNOWN COMMAND\0");
            return;
          }
          commandRead = true;
          buffer = buffer.subarray(nul + 1);
        }

        while (buffer.length >= 4) {
          const length = buffer.readUInt32BE(0);
          if (length === 0) {
            socket.end(reply(payload));
            return;
          }
          if (buffer.length < 4 + length) return;
          payload = Buffer.concat([payload, buffer.subarray(4, 4 + length)]);
          buffer = buffer.subarray(4 + length);
        }
      });
    });
    await new Promise<void>((resolve) =>
      server!.listen(0, "127.0.0.1", resolve),
    );
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("No port");
    return address.port;
  }

  async function stagedFile(): Promise<string> {
    root = await mkdtemp(path.join(tmpdir(), "letters-instream-"));
    const filePath = path.join(root, "letter.pdf");
    await writeFile(filePath, Buffer.from("%PDF-1.4\nhello\n", "latin1"));
    return filePath;
  }

  test("sends framed chunks and accepts a clean verdict", async () => {
    let received: Buffer = Buffer.alloc(0);
    const port = await listen((payload) => {
      received = payload;
      return "stream: OK\0";
    });
    const filePath = await stagedFile();

    await expect(
      scanFileWithClamd(filePath, {
        host: "127.0.0.1",
        port,
        chunkSize: 4,
        connectTimeoutMs: 1_000,
        socketTimeoutMs: 1_000,
        overallTimeoutMs: 2_000,
      }),
    ).resolves.toEqual({ verdict: "CLEAN", mode: "clamav" });
    expect(received.toString("utf8")).toBe("%PDF-1.4\nhello\n");
  });

  test("reports FOUND from clamd as INFECTED", async () => {
    const port = await listen(() => "stream: Win.Test.EICAR FOUND\0");
    const filePath = await stagedFile();

    await expect(
      scanFileWithClamd(filePath, {
        host: "127.0.0.1",
        port,
        connectTimeoutMs: 1_000,
        socketTimeoutMs: 1_000,
        overallTimeoutMs: 2_000,
      }),
    ).resolves.toEqual({
      verdict: "INFECTED",
      mode: "clamav",
      signature: "Win.Test.EICAR",
    });
  });

  test("rejects clamd errors and unreachable scanners", async () => {
    const errorPort = await listen(() => "stream: ERROR\0");
    const filePath = await stagedFile();

    await expect(
      scanFileWithClamd(filePath, {
        host: "127.0.0.1",
        port: errorPort,
        connectTimeoutMs: 1_000,
        socketTimeoutMs: 1_000,
        overallTimeoutMs: 2_000,
      }),
    ).rejects.toThrow(/scan failed/i);

    await expect(
      scanFileWithClamd(filePath, {
        host: "127.0.0.1",
        port: 1,
        connectTimeoutMs: 200,
        socketTimeoutMs: 200,
        overallTimeoutMs: 500,
      }),
    ).rejects.toThrow(/ClamAV/i);
  });
});
