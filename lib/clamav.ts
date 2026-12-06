import { Buffer } from "node:buffer";
import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { Socket } from "node:net";
import type { Readable } from "node:stream";

/**
 * ClamAV integration for the upload pipeline (PLAN.md §2.1).
 *
 * Production uses clamd's `zINSTREAM` protocol over TCP. When `CLAMAV_HOST` is
 * unset we use a deliberately narrow local fallback suitable for local dev: it
 * detects the standard EICAR test string and reports everything else CLEAN.
 * The fallback never accepts a detected infection, and downloads remain
 * CLEAN-only regardless of which mode produced the verdict.
 */

export type ScanVerdict = "CLEAN" | "INFECTED" | "FAILED";
export type ScanMode = "clamav" | "local-signature";

export type ClamScanResult = {
  verdict: "CLEAN" | "INFECTED";
  mode: ScanMode;
  signature?: string;
};

export type ParsedClamdResponse = {
  verdict: ScanVerdict;
  signature?: string;
  error?: string;
};

export type ClamdOptions = {
  host: string;
  port: number;
  connectTimeoutMs: number;
  socketTimeoutMs: number;
  overallTimeoutMs: number;
  chunkSize: number;
};

export const DEFAULT_CLAMD_OPTIONS = {
  connectTimeoutMs: 5_000,
  socketTimeoutMs: 15_000,
  overallTimeoutMs: 60_000,
  chunkSize: 64 * 1024,
} as const;

/** The standard, harmless antivirus test file (68 bytes). */
export const EICAR_TEST_STRING =
  "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*";

/**
 * Pure parser for a clamd `INSTREAM` reply. Replies are usually
 * `stream: OK\0` or `stream: <signature> FOUND\0`; errors are reported as
 * `stream: ERROR\0` or `INSTREAM size limit exceeded. ERROR\0`.
 */
export function parseClamdResponse(raw: string): ParsedClamdResponse {
  const lines = raw
    .replace(/\0/g, "\n")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    return { verdict: "FAILED", error: "empty clamd response" };
  }

  const found = lines.find((line) => /^stream:\s+.+\s+FOUND$/i.test(line));
  if (found) {
    return {
      verdict: "INFECTED",
      signature: found
        .replace(/^stream:\s+/i, "")
        .replace(/\s+FOUND$/i, "")
        .trim(),
    };
  }

  if (lines.some((line) => /^stream:\s*OK$/i.test(line))) {
    return { verdict: "CLEAN" };
  }

  return { verdict: "FAILED", error: lines.join(" ") };
}

export function containsEicar(bytes: Uint8Array): boolean {
  return Buffer.from(bytes).includes(Buffer.from(EICAR_TEST_STRING, "latin1"));
}

export function isClamavConfigured(): boolean {
  return Boolean(/*turbopackIgnore: true*/ process.env.CLAMAV_HOST?.trim());
}

/**
 * The EICAR-only fallback is a development/test convenience. Production and
 * staging fail closed unless a real clamd host is configured.
 */
export function isLocalScanFallbackAllowed(): boolean {
  return (
    /*turbopackIgnore: true*/ process.env.NODE_ENV === "development" ||
    /*turbopackIgnore: true*/ process.env.NODE_ENV === "test"
  );
}

export function getScanMode(): ScanMode {
  if (isClamavConfigured()) return "clamav";
  if (!isLocalScanFallbackAllowed()) {
    throw new Error(
      "CLAMAV_HOST must be set to scan uploads outside development and test.",
    );
  }
  return "local-signature";
}

export function resolveClamdOptions(
  overrides: Partial<ClamdOptions> = {},
): ClamdOptions {
  const host =
    overrides.host ?? /*turbopackIgnore: true*/ process.env.CLAMAV_HOST?.trim();
  const port =
    overrides.port ??
    Number(/*turbopackIgnore: true*/ process.env.CLAMAV_PORT ?? "3310");

  if (!host) {
    throw new Error("CLAMAV_HOST must be set to scan with clamd.");
  }
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error("CLAMAV_PORT must be a valid TCP port.");
  }

  return {
    host,
    port,
    connectTimeoutMs:
      overrides.connectTimeoutMs ?? DEFAULT_CLAMD_OPTIONS.connectTimeoutMs,
    socketTimeoutMs:
      overrides.socketTimeoutMs ?? DEFAULT_CLAMD_OPTIONS.socketTimeoutMs,
    overallTimeoutMs:
      overrides.overallTimeoutMs ?? DEFAULT_CLAMD_OPTIONS.overallTimeoutMs,
    chunkSize: overrides.chunkSize ?? DEFAULT_CLAMD_OPTIONS.chunkSize,
  };
}

/**
 * Streams a staged file to clamd with `zINSTREAM\0`, a 4-byte big-endian
 * length prefix per chunk and a zero-length terminator. Reachable + OK is
 * CLEAN, reachable + FOUND is INFECTED; every other outcome rejects so an
 * unscanned file can never be promoted to the documents root.
 */
export function scanFileWithClamd(
  filePath: string,
  overrides: Partial<ClamdOptions> = {},
): Promise<ClamScanResult> {
  let options: ClamdOptions;
  try {
    options = resolveClamdOptions(overrides);
  } catch (error) {
    return Promise.reject(error);
  }

  return new Promise<ClamScanResult>((resolve, reject) => {
    const socket = new Socket();
    let settled = false;
    let response = "";
    let stagedStream: Readable | undefined;
    const timers: {
      connect?: NodeJS.Timeout;
      overall?: NodeJS.Timeout;
    } = {};

    const cleanup = () => {
      clearTimeout(timers.connect);
      clearTimeout(timers.overall);
      socket.setTimeout(0);
    };
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      stagedStream?.destroy();
      socket.destroy();
      reject(error);
    };
    const finish = (result: ClamScanResult) => {
      if (settled) return;
      settled = true;
      cleanup();
      socket.destroy();
      resolve(result);
    };

    timers.connect = setTimeout(
      () =>
        fail(
          new Error(
            `Could not connect to clamd at ${options.host}:${options.port} within ${options.connectTimeoutMs} ms.`,
          ),
        ),
      options.connectTimeoutMs,
    );
    timers.overall = setTimeout(
      () =>
        fail(
          new Error(
            `ClamAV scan of "${filePath}" timed out after ${options.overallTimeoutMs} ms.`,
          ),
        ),
      options.overallTimeoutMs,
    );
    socket.setTimeout(options.socketTimeoutMs, () =>
      fail(new Error(`ClamAV socket timed out while scanning "${filePath}".`)),
    );
    socket.once("error", (error) =>
      fail(new Error(`ClamAV connection failed: ${error.message}`)),
    );
    socket.on("data", (chunk) => {
      response += chunk.toString("utf8");
    });
    socket.once("close", () => {
      if (settled) return;
      const parsed = parseClamdResponse(response);
      if (parsed.verdict === "FAILED") {
        fail(
          new Error(
            `ClamAV scan failed: ${parsed.error ?? "unknown clamd response"}.`,
          ),
        );
        return;
      }
      finish({
        verdict: parsed.verdict,
        mode: "clamav",
        signature: parsed.signature,
      });
    });
    socket.once("connect", () => {
      clearTimeout(timers.connect);
      socket.write("zINSTREAM\0");

      const stream = createReadStream(filePath, {
        highWaterMark: options.chunkSize,
      });
      stagedStream = stream;
      stream.on("data", (chunk: string | Buffer) => {
        if (settled) {
          stream.destroy();
          return;
        }
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        const length = Buffer.allocUnsafe(4);
        length.writeUInt32BE(bytes.length, 0);
        if (!socket.write(Buffer.concat([length, bytes]))) {
          stream.pause();
          socket.once("drain", () => {
            if (!settled) stream.resume();
          });
        }
      });
      stream.once("error", (error) =>
        fail(new Error(`Could not read staged upload: ${error.message}`)),
      );
      stream.once("end", () => {
        // Zero-length chunk terminates the INSTREAM command.
        if (!settled) socket.end(Buffer.alloc(4));
      });
    });
    socket.connect(options.port, options.host);
  });
}

/**
 * Local-development fallback: detects the EICAR test string only. It is not a
 * replacement for signature updates; production must configure CLAMAV_HOST.
 */
export async function scanFileWithLocalSignatures(
  filePath: string,
): Promise<ClamScanResult> {
  const bytes = await readFile(filePath);
  if (containsEicar(bytes)) {
    return {
      verdict: "INFECTED",
      signature: "EICAR-Test-File",
      mode: "local-signature",
    };
  }
  return { verdict: "CLEAN", mode: "local-signature" };
}

/**
 * Uses clamd when configured. Without it, development and test may use the
 * local EICAR fallback; every other environment fails closed so an unscanned
 * file is never promoted.
 */
export function scanStagedFile(filePath: string): Promise<ClamScanResult> {
  if (isClamavConfigured()) return scanFileWithClamd(filePath);
  if (!isLocalScanFallbackAllowed()) {
    return Promise.reject(
      new Error(
        "Upload scanning is unavailable: CLAMAV_HOST is not configured outside development and test.",
      ),
    );
  }
  return scanFileWithLocalSignatures(filePath);
}
