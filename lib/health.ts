import { Socket } from "node:net";

export type CheckStatus = "ok" | "error" | "skipped";

export type CheckResult = {
  status: CheckStatus;
  latencyMs?: number;
};

export type HealthReport = {
  status: "ok" | "degraded" | "error";
  checks: {
    database: CheckResult;
    clamav: CheckResult;
    documents: CheckResult;
  };
  version: string;
  time: string;
};

export type HealthDependencies = {
  checkDatabase: () => Promise<void>;
  /** Returns `null` when the check is not configured. */
  checkClamav: (() => Promise<void>) | null;
  /** Document-store mount (sentinel file); `null` when not configured. */
  checkDocuments?: (() => Promise<void>) | null;
  version?: string;
  now?: () => Date;
  timeoutMs?: number;
  onError?: (check: string, error: unknown) => void;
};

export const DEFAULT_TIMEOUT_MS = 3_000;

export function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`Timed out after ${timeoutMs} ms`)),
      timeoutMs,
    );
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function runCheck(
  name: string,
  check: (() => Promise<void>) | null,
  timeoutMs: number,
  onError: HealthDependencies["onError"],
): Promise<CheckResult> {
  if (!check) return { status: "skipped" };

  const started = performance.now();
  try {
    await withTimeout(check(), timeoutMs);
    return {
      status: "ok",
      latencyMs: Math.round(performance.now() - started),
    };
  } catch (error) {
    onError?.(name, error);
    return {
      status: "error",
      latencyMs: Math.round(performance.now() - started),
    };
  }
}

/**
 * The database is required: its failure makes the app unhealthy (HTTP 503).
 * ClamAV and the document-store mount only degrade the app because uploads
 * and downloads can be blocked independently without losing records.
 */
export async function runHealthChecks(
  deps: HealthDependencies,
): Promise<{ httpStatus: 200 | 503; report: HealthReport }> {
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const [database, clamav, documents] = await Promise.all([
    runCheck("database", deps.checkDatabase, timeoutMs, deps.onError),
    runCheck("clamav", deps.checkClamav, timeoutMs, deps.onError),
    runCheck("documents", deps.checkDocuments ?? null, timeoutMs, deps.onError),
  ]);

  const status =
    database.status === "error"
      ? "error"
      : clamav.status === "error" || documents.status === "error"
        ? "degraded"
        : "ok";

  return {
    httpStatus: status === "error" ? 503 : 200,
    report: {
      status,
      checks: { database, clamav, documents },
      version: deps.version ?? "dev",
      time: (deps.now?.() ?? new Date()).toISOString(),
    },
  };
}

/** Sends clamd's `zPING` command and expects `PONG`. */
export function pingClamd(
  host: string,
  port: number,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = new Socket();
    let response = "";

    const fail = (error: Error) => {
      socket.destroy();
      reject(error);
    };

    socket.setTimeout(timeoutMs, () =>
      fail(new Error(`clamd did not respond within ${timeoutMs} ms`)),
    );
    socket.once("error", fail);
    socket.on("data", (chunk) => {
      response += chunk.toString("utf8");
    });
    socket.once("close", () => {
      if (response.replace(/\0/g, "").trim() === "PONG") resolve();
      else reject(new Error(`Unexpected clamd response: ${response}`));
    });
    socket.connect(port, host, () => {
      socket.end("zPING\0");
    });
  });
}
