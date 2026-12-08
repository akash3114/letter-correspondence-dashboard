import { createServer, type Server } from "node:net";
import { afterEach, describe, expect, test, vi } from "vitest";

import type { DocumentStore } from "@/lib/documents/store";
import { pingClamd, runHealthChecks } from "@/lib/health";

function documentStore(healthy: () => Promise<boolean>): DocumentStore {
  return {
    provider: "LOCAL",
    healthy,
    put: vi.fn(),
    open: vi.fn(),
    stat: vi.fn(),
    remove: vi.fn(),
  } as unknown as DocumentStore;
}

const ok = () => Promise.resolve();
const fail = () => Promise.reject(new Error("boom"));
const now = () => new Date("2026-11-26T00:00:00.000Z");

describe("runHealthChecks", () => {
  test("reports ok when all checks pass", async () => {
    const { httpStatus, report } = await runHealthChecks({
      checkDatabase: ok,
      checkClamav: ok,
      version: "1.2.3",
      now,
    });

    expect(httpStatus).toBe(200);
    expect(report).toMatchObject({
      status: "ok",
      checks: { database: { status: "ok" }, clamav: { status: "ok" } },
      version: "1.2.3",
      time: "2026-11-26T00:00:00.000Z",
    });
  });

  test("returns 503 when the database fails, without leaking the error", async () => {
    const onError = vi.fn();
    const { httpStatus, report } = await runHealthChecks({
      checkDatabase: fail,
      checkClamav: ok,
      onError,
    });

    expect(httpStatus).toBe(503);
    expect(report.status).toBe("error");
    expect(JSON.stringify(report)).not.toContain("boom");
    expect(onError).toHaveBeenCalledWith("database", expect.any(Error));
  });

  test("is degraded but available when only ClamAV fails", async () => {
    const { httpStatus, report } = await runHealthChecks({
      checkDatabase: ok,
      checkClamav: fail,
    });

    expect(httpStatus).toBe(200);
    expect(report.status).toBe("degraded");
  });

  test("skips ClamAV when it is not configured", async () => {
    const { report } = await runHealthChecks({
      checkDatabase: ok,
      checkClamav: null,
    });

    expect(report.status).toBe("ok");
    expect(report.checks.clamav).toEqual({ status: "skipped" });
  });

  test("reports the local document store and runs its health check", async () => {
    const healthy = vi.fn().mockResolvedValue(true);

    const { httpStatus, report } = await runHealthChecks({
      checkDatabase: ok,
      checkClamav: null,
      documentStore: documentStore(healthy),
    });

    expect(httpStatus).toBe(200);
    expect(report.status).toBe("ok");
    expect(report.checks.documents).toMatchObject({
      status: "ok",
      provider: "LOCAL",
    });
    expect(healthy).toHaveBeenCalledOnce();
  });

  test("degrades when the local document store is unhealthy", async () => {
    const healthy = vi.fn().mockResolvedValue(false);

    const { httpStatus, report } = await runHealthChecks({
      checkDatabase: ok,
      checkClamav: null,
      documentStore: documentStore(healthy),
    });

    expect(httpStatus).toBe(200);
    expect(report.status).toBe("degraded");
    expect(report.checks.documents).toMatchObject({
      status: "error",
      provider: "LOCAL",
    });
  });

  test("fails a check that exceeds the timeout", async () => {
    const { httpStatus } = await runHealthChecks({
      checkDatabase: () => new Promise(() => {}),
      checkClamav: null,
      timeoutMs: 20,
    });

    expect(httpStatus).toBe(503);
  });
});

describe("pingClamd", () => {
  let server: Server | undefined;

  afterEach(() => {
    server?.close();
    server = undefined;
  });

  async function listen(reply: (command: string) => string | null) {
    server = createServer({ allowHalfOpen: true }, (socket) => {
      let received = "";
      socket.on("data", (chunk) => {
        received += chunk.toString();
        if (!received.endsWith("\0")) return;
        const response = reply(received);
        if (response === null) return;
        socket.end(response);
      });
    });
    await new Promise<void>((resolve) =>
      server!.listen(0, "127.0.0.1", resolve),
    );
    const address = server.address();
    if (typeof address !== "object" || !address) throw new Error("No port");
    return address.port;
  }

  test("resolves when clamd answers PONG", async () => {
    const port = await listen((command) =>
      command === "zPING\0" ? "PONG\0" : "UNKNOWN COMMAND\0",
    );
    await expect(pingClamd("127.0.0.1", port)).resolves.toBeUndefined();
  });

  test("rejects an unexpected response", async () => {
    const port = await listen(() => "UNKNOWN COMMAND\0");
    await expect(pingClamd("127.0.0.1", port)).rejects.toThrow(/Unexpected/);
  });

  test("rejects when clamd does not answer in time", async () => {
    const port = await listen(() => null);
    await expect(pingClamd("127.0.0.1", port, 50)).rejects.toThrow(/respond/);
  });
});
