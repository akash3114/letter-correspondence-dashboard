import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  GraphError,
  createGraphClient,
  type GraphFetch,
} from "@/lib/documents/graph-client";
import {
  UPLOAD_CHUNK_BYTES,
  createSharePointDocumentStore,
} from "@/lib/documents/sharepoint-store";
import { buildSharePointStoragePath } from "@/lib/documents/sharepoint-path";
import type { GraphConfig } from "@/lib/documents/graph-config";

const CONFIG: GraphConfig = {
  tenantId: "tenant.test",
  clientId: "client-id",
  clientSecret: "client-secret-value",
  siteId: "site-id",
  driveId: "drive-id",
};

const MATTER_ID = "123e4567-e89b-42d3-a456-426614174000";
const PDF_BYTES = Buffer.from(
  "%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n",
  "latin1",
);
const STORAGE_PATH = buildSharePointStoragePath({
  entityCode: "NHIT-EASTERN",
  projectCode: "PROJ 1",
  matterId: MATTER_ID,
  fileName: "letter 50%.pdf",
});

type Call = {
  url: string;
  method: string;
  headers: Headers;
  body: unknown;
  signal: AbortSignal | null | undefined;
};

function json(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function recordedCall(url: string, init?: RequestInit): Call {
  return {
    url,
    method: (init?.method ?? "GET").toUpperCase(),
    headers: new Headers(init?.headers),
    body: init?.body,
    signal: init?.signal,
  };
}

function tokenFetch(handler: (call: Call) => Response | Promise<Response>) {
  return (async (url: string, init?: RequestInit) => {
    const call = recordedCall(url, init);
    if (new URL(url).hostname === "login.microsoftonline.com") {
      return json({ access_token: "test-access-token", expires_in: 3600 });
    }
    return handler(call);
  }) satisfies GraphFetch;
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

let root: string;
let sourcePath: string;

async function writeSource(bytes: Uint8Array = PDF_BYTES): Promise<string> {
  const file = path.join(
    root,
    `source-${Math.random().toString(16).slice(2)}.pdf`,
  );
  await writeFile(file, bytes);
  return file;
}

async function readStream(stream: ReadableStream<Uint8Array>): Promise<Buffer> {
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

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "letters-sharepoint-store-"));
  sourcePath = await writeSource();
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("SharePoint path constants", () => {
  it("uses 10 MiB upload-session chunks", () => {
    expect(UPLOAD_CHUNK_BYTES).toBe(10 * 1024 * 1024);
  });
});

describe("SharePointDocumentStore upload", () => {
  it("ensures folders, uploads simply with conflict fail, and reads content back", async () => {
    const calls: Call[] = [];
    let contentReads = 0;
    const fetchImpl = tokenFetch((call) => {
      calls.push(call);
      const { pathname } = new URL(call.url);

      if (pathname.endsWith("/children")) {
        return json({ id: "folder-id" }, 201);
      }
      if (call.method === "PUT" && pathname.endsWith(":/content")) {
        return json({ id: "item-1", size: PDF_BYTES.length }, 201);
      }
      if (call.method === "GET" && pathname.endsWith("/items/item-1/content")) {
        contentReads += 1;
        return new Response(PDF_BYTES, { status: 200 });
      }
      if (call.method === "GET" && pathname.endsWith("/items/item-1")) {
        return json({ id: "item-1", size: PDF_BYTES.length });
      }
      if (call.method === "DELETE" && pathname.endsWith("/items/item-1")) {
        return new Response(null, { status: 204 });
      }
      return json({ error: { code: "notFound" } }, 404);
    });

    const store = createSharePointDocumentStore({
      config: CONFIG,
      fetchImpl,
    });

    await expect(
      store.put({
        localPath: sourcePath,
        storagePath: STORAGE_PATH,
        sha256: sha256(PDF_BYTES),
      }),
    ).resolves.toEqual({ key: "item-1" });

    expect(contentReads).toBe(1);
    expect(await store.stat("item-1")).toEqual({ sizeBytes: PDF_BYTES.length });
    expect(await readStream(await store.open("item-1"))).toEqual(PDF_BYTES);

    const puts = calls.filter((call) => call.method === "PUT");
    expect(puts).toHaveLength(1);
    expect(puts[0].url).toContain(
      "/root:/NHIT-EASTERN/PROJ%201/Claims/" +
        `${MATTER_ID}/documents/letter%2050%25.pdf:/content`,
    );
    expect(puts[0].url).toContain("@microsoft.graph.conflictBehavior=fail");
    expect(puts[0].url).not.toContain("%2520");
    expect(Buffer.from(puts[0].body as Uint8Array)).toEqual(PDF_BYTES);

    const folderCalls = calls.filter((call) => call.method === "POST");
    expect(folderCalls.length).toBe(5);
    for (const call of folderCalls) {
      const body = JSON.parse(String(call.body)) as {
        name?: string;
        folder?: unknown;
        "@microsoft.graph.conflictBehavior"?: string;
      };
      expect(body.folder).toEqual({});
      expect(body["@microsoft.graph.conflictBehavior"]).toBe("fail");
    }
    expect(folderCalls.map((call) => call.url)).toEqual([
      expect.stringContaining("/root/children"),
      expect.stringContaining("/root:/NHIT-EASTERN:/children"),
      expect.stringContaining("/root:/NHIT-EASTERN/PROJ%201:/children"),
      expect.stringContaining("/root:/NHIT-EASTERN/PROJ%201/Claims:/children"),
      expect.stringContaining(
        `/root:/NHIT-EASTERN/PROJ%201/Claims/${MATTER_ID}:/children`,
      ),
    ]);
  });

  it("uses an upload session with 10 MiB-style chunk ranges for large files", async () => {
    const bytes = Buffer.alloc(10, 0x41);
    const localPath = await writeSource(bytes);
    const calls: Call[] = [];
    const ranges: string[] = [];
    let contentRead = false;

    const fetchImpl = tokenFetch((call) => {
      calls.push(call);
      const { hostname, pathname } = new URL(call.url);

      if (hostname === "contoso.sharepoint.com") {
        ranges.push(String(call.headers.get("content-range")));
        const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(
          String(call.headers.get("content-range")),
        );
        const end = Number(range?.[2]);
        const total = Number(range?.[3]);
        return end + 1 === total
          ? json({ id: "item-2", size: bytes.length }, 201)
          : new Response(null, { status: 202 });
      }
      if (pathname.endsWith(":/createUploadSession")) {
        return json({
          uploadUrl: "https://contoso.sharepoint.com/session/abc",
        });
      }
      if (pathname.endsWith("/children")) return json({ id: "folder" }, 201);
      if (pathname.endsWith("/items/item-2/content")) {
        contentRead = true;
        return new Response(bytes, { status: 200 });
      }
      if (pathname.endsWith("/items/item-2")) {
        return json({ id: "item-2", size: bytes.length });
      }
      return json({ error: { code: "notFound" } }, 404);
    });

    const store = createSharePointDocumentStore({
      config: CONFIG,
      fetchImpl,
      simpleUploadMaxBytes: 8,
      chunkSizeBytes: 4,
    });

    await expect(
      store.put({
        localPath,
        storagePath: STORAGE_PATH,
        sha256: sha256(bytes),
      }),
    ).resolves.toEqual({ key: "item-2" });

    expect(ranges).toEqual(["bytes 0-3/10", "bytes 4-7/10", "bytes 8-9/10"]);
    expect(contentRead).toBe(true);
    const session = calls.find((call) =>
      call.url.endsWith(":/createUploadSession"),
    );
    expect(session?.method).toBe("POST");
    expect(JSON.parse(String(session?.body))).toMatchObject({
      item: {
        "@microsoft.graph.conflictBehavior": "fail",
        name: "letter 50%.pdf",
      },
    });
    const sessionPuts = calls.filter(
      (call) => new URL(call.url).hostname === "contoso.sharepoint.com",
    );
    expect(
      sessionPuts.every((call) => !call.headers.has("authorization")),
    ).toBe(true);
  });

  it("rejects an off-tenant upload session before sending any chunk", async () => {
    const bytes = Buffer.alloc(10, 0x41);
    const localPath = await writeSource(bytes);
    const calls: Call[] = [];

    const fetchImpl = tokenFetch((call) => {
      calls.push(call);
      const { pathname } = new URL(call.url);
      if (pathname.endsWith("/children")) return json({ id: "folder" }, 201);
      if (pathname.endsWith(":/createUploadSession")) {
        return json({ uploadUrl: "https://evil.example/session/abc" });
      }
      return json({}, 500);
    });
    const store = createSharePointDocumentStore({
      config: CONFIG,
      fetchImpl,
      simpleUploadMaxBytes: 8,
      chunkSizeBytes: 4,
    });

    await expect(
      store.put({
        localPath,
        storagePath: STORAGE_PATH,
        sha256: sha256(bytes),
      }),
    ).rejects.toThrow(/invalidUploadUrl|upload/i);
    expect(
      calls.some((call) => new URL(call.url).hostname === "evil.example"),
    ).toBe(false);
  });

  it("fails on an existing item and never reads or deletes it", async () => {
    const calls: Call[] = [];
    const fetchImpl = tokenFetch((call) => {
      calls.push(call);
      if (call.method === "PUT") {
        return json({ error: { code: "nameAlreadyExists" } }, 409);
      }
      if (call.url.includes("/children")) return json({}, 201);
      return json({}, 500);
    });
    const store = createSharePointDocumentStore({
      config: CONFIG,
      fetchImpl,
    });

    await expect(
      store.put({
        localPath: sourcePath,
        storagePath: STORAGE_PATH,
        sha256: sha256(PDF_BYTES),
      }),
    ).rejects.toMatchObject({ status: 409 });

    expect(
      calls.some(
        (call) => call.method === "GET" && call.url.includes("/items/"),
      ),
    ).toBe(false);
    expect(calls.some((call) => call.method === "DELETE")).toBe(false);
  });

  it("fails on an existing upload-session target without sending chunks", async () => {
    const calls: Call[] = [];
    const fetchImpl = tokenFetch((call) => {
      calls.push(call);
      if (call.url.includes("/children")) return json({}, 201);
      if (call.url.endsWith(":/createUploadSession")) {
        return json({ error: { code: "nameAlreadyExists" } }, 409);
      }
      return json({}, 500);
    });
    const store = createSharePointDocumentStore({
      config: CONFIG,
      fetchImpl,
      simpleUploadMaxBytes: 0,
    });

    await expect(
      store.put({
        localPath: sourcePath,
        storagePath: STORAGE_PATH,
        sha256: sha256(PDF_BYTES),
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(calls.some((call) => call.method === "PUT")).toBe(false);
  });

  it("deletes only the newly uploaded item when the read-back hash mismatches", async () => {
    const calls: Call[] = [];
    const fetchImpl = tokenFetch((call) => {
      calls.push(call);
      const { pathname } = new URL(call.url);
      if (call.url.includes("/children")) return json({}, 201);
      if (call.method === "PUT" && pathname.endsWith(":/content")) {
        return json({ id: "item-3", size: PDF_BYTES.length }, 201);
      }
      if (pathname.endsWith("/items/item-3/content")) {
        return new Response(Buffer.from("different bytes"), { status: 200 });
      }
      if (pathname.endsWith("/items/item-3")) {
        return new Response(null, { status: 204 });
      }
      return json({}, 404);
    });
    const store = createSharePointDocumentStore({
      config: CONFIG,
      fetchImpl,
    });

    await expect(
      store.put({
        localPath: sourcePath,
        storagePath: STORAGE_PATH,
        sha256: sha256(PDF_BYTES),
      }),
    ).rejects.toThrow(/SHA-256/i);

    const deletes = calls.filter((call) => call.method === "DELETE");
    expect(deletes).toHaveLength(1);
    expect(deletes[0].url).toContain("/items/item-3");
    expect(deletes.some((call) => call.url.includes("/root:")).valueOf()).toBe(
      false,
    );
  });

  it("refuses a safe but wrong hierarchy before contacting Graph", async () => {
    let calls = 0;
    const store = createSharePointDocumentStore({
      config: CONFIG,
      fetchImpl: tokenFetch(() => {
        calls += 1;
        return json({}, 200);
      }),
    });

    await expect(
      store.put({
        localPath: sourcePath,
        storagePath: `NHIT-EASTERN/OTHER/Wrong/${MATTER_ID}/documents/letter.pdf`,
        sha256: sha256(PDF_BYTES),
      }),
    ).rejects.toThrow(/documentPath/i);
    expect(calls).toBe(0);
  });

  it("refuses a local source whose hash does not match before uploading", async () => {
    const calls: Call[] = [];
    const store = createSharePointDocumentStore({
      config: CONFIG,
      fetchImpl: tokenFetch((call) => {
        calls.push(call);
        return json({}, 200);
      }),
    });

    await expect(
      store.put({
        localPath: sourcePath,
        storagePath: STORAGE_PATH,
        sha256: sha256(Buffer.from("wrong")),
      }),
    ).rejects.toThrow(/SHA-256/i);
    expect(calls).toHaveLength(0);
  });
});

describe("SharePointDocumentStore open/stat/remove/health", () => {
  it("streams item content by item id and hides provider URLs", async () => {
    const calls: Call[] = [];
    const store = createSharePointDocumentStore({
      config: CONFIG,
      fetchImpl: tokenFetch((call) => {
        calls.push(call);
        const { pathname } = new URL(call.url);
        if (pathname.endsWith("/items/item%201/content")) {
          return new Response(PDF_BYTES, { status: 200 });
        }
        return json({ error: { code: "notFound" } }, 404);
      }),
    });

    expect(await readStream(await store.open("item 1"))).toEqual(PDF_BYTES);
    expect(calls[0].url).toContain("/items/item%201/content");
    expect(calls[0].url).not.toContain("%2520");
  });

  it("rejects unsafe item ids without contacting Graph", async () => {
    let calls = 0;
    const store = createSharePointDocumentStore({
      config: CONFIG,
      fetchImpl: tokenFetch(() => {
        calls += 1;
        return json({}, 200);
      }),
    });

    await expect(store.open("../other")).rejects.toMatchObject({
      status: 0,
      code: "invalidItemId",
    });
    await expect(store.stat("folder/item")).rejects.toMatchObject({
      status: 0,
      code: "invalidItemId",
    });
    expect(calls).toBe(0);
  });

  it("finds an item by exact storage path without returning a URL", async () => {
    const calls: Call[] = [];
    const store = createSharePointDocumentStore({
      config: CONFIG,
      fetchImpl: tokenFetch((call) => {
        calls.push(call);
        if (call.url.includes("letter%2050%25.pdf")) {
          return json({ id: "item-path" });
        }
        return json({ error: { code: "itemNotFound" } }, 404);
      }),
    });

    expect(await store.findByStoragePath(STORAGE_PATH)).toEqual({
      key: "item-path",
    });
    const missing = buildSharePointStoragePath({
      entityCode: "NHIT-EASTERN",
      projectCode: "PROJ 1",
      matterId: MATTER_ID,
      fileName: "missing.pdf",
    });
    expect(await store.findByStoragePath(missing)).toBeNull();
    expect(calls[0].method).toBe("GET");
    expect(calls[0].url).not.toContain("/content");
  });

  it("returns null for a missing item and tolerates a missing remote delete", async () => {
    const calls: Call[] = [];
    const store = createSharePointDocumentStore({
      config: CONFIG,
      fetchImpl: tokenFetch((call) => {
        calls.push(call);
        if (call.method === "DELETE")
          return new Response(null, { status: 404 });
        return json({ error: { code: "itemNotFound" } }, 404);
      }),
    });

    expect(await store.stat("missing")).toBeNull();
    await expect(store.remove("missing")).resolves.toBeUndefined();
  });

  it("checks the token, site and drive for health", async () => {
    let driveStatus = 200;
    let siteRequests = 0;
    let driveRequests = 0;
    const store = createSharePointDocumentStore({
      config: CONFIG,
      fetchImpl: tokenFetch((call) => {
        const { pathname } = new URL(call.url);
        if (pathname.startsWith("/v1.0/sites/")) {
          siteRequests += 1;
          return json({ id: "site-id" });
        }
        if (pathname.startsWith("/v1.0/drives/")) {
          driveRequests += 1;
          return json({ id: "drive-id" }, driveStatus);
        }
        return json({}, 404);
      }),
    });

    await expect(store.healthy()).resolves.toBe(true);
    expect(siteRequests).toBe(1);
    expect(driveRequests).toBe(1);

    driveStatus = 403;
    await expect(store.healthy()).resolves.toBe(false);
  });

  it("removes a disposable folder by path", async () => {
    const calls: Call[] = [];
    const store = createSharePointDocumentStore({
      config: CONFIG,
      fetchImpl: tokenFetch((call) => {
        calls.push(call);
        return new Response(null, { status: 204 });
      }),
    });

    await expect(
      store.removeFolder("GRAPH-SMOKE-ENTITY/SMOKE-1"),
    ).resolves.toBeUndefined();
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe("DELETE");
    expect(calls[0].url).toBe(
      "https://graph.microsoft.com/v1.0/drives/drive-id/root:/GRAPH-SMOKE-ENTITY/SMOKE-1",
    );
  });
});

describe("Graph client auth, retry and sanitization", () => {
  it("rejects absolute paths before fetching a token", async () => {
    let calls = 0;
    const client = createGraphClient({
      config: CONFIG,
      fetchImpl: (async () => {
        calls += 1;
        return json({});
      }) satisfies GraphFetch,
    });

    await expect(
      client.graphFetch("https://other.example.test/sites/site-id"),
    ).rejects.toMatchObject({ status: 0, code: "invalidPath" });
    await expect(
      client.graphFetch("//other.example.test/sites/site-id"),
    ).rejects.toMatchObject({ status: 0, code: "invalidPath" });
    expect(calls).toBe(0);
  });

  it("rejects a followed redirect to a non-Microsoft host", async () => {
    const fetchImpl = (async (url: string) => {
      if (new URL(url).hostname === "login.microsoftonline.com") {
        return json({ access_token: "token", expires_in: 3600 });
      }
      const response = json({ id: "site-id" });
      Object.defineProperty(response, "redirected", { value: true });
      Object.defineProperty(response, "url", {
        value: "https://other.example.test/sites/site-id",
      });
      return response;
    }) satisfies GraphFetch;
    const client = createGraphClient({ config: CONFIG, fetchImpl });

    await expect(client.graphFetch("/sites/site-id")).rejects.toMatchObject({
      status: 0,
      code: "unexpectedRedirect",
    });
  });

  it("caches the client-credentials token until shortly before expiry", async () => {
    let now = 0;
    let tokenCalls = 0;
    let siteCalls = 0;
    const client = createGraphClient({
      config: CONFIG,
      now: () => now,
      fetchImpl: (async (url, init) => {
        void init;
        if (new URL(url).hostname === "login.microsoftonline.com") {
          tokenCalls += 1;
          return json({ access_token: "cached-token", expires_in: 3600 });
        }
        siteCalls += 1;
        return json({ id: "site-id" });
      }) satisfies GraphFetch,
    });

    await client.graphFetch("/sites/site-id");
    await client.graphFetch("/sites/site-id");
    expect(tokenCalls).toBe(1);

    now = 3_600_000;
    await client.graphFetch("/sites/site-id");
    expect(tokenCalls).toBe(2);
    expect(siteCalls).toBe(3);
  });

  it("deduplicates concurrent token requests", async () => {
    let tokenCalls = 0;
    const client = createGraphClient({
      config: CONFIG,
      fetchImpl: (async (url) => {
        if (new URL(url).hostname === "login.microsoftonline.com") {
          tokenCalls += 1;
        }
        return json({ access_token: "deduped", expires_in: 3600 });
      }) satisfies GraphFetch,
    });

    await Promise.all([
      client.graphFetch("/sites/site-id"),
      client.graphFetch("/sites/site-id"),
      client.graphFetch("/sites/site-id"),
    ]);
    expect(tokenCalls).toBe(1);
  });

  it("refreshes once on a 401 and does not loop", async () => {
    let tokenCalls = 0;
    let siteCalls = 0;
    const client = createGraphClient({
      config: CONFIG,
      fetchImpl: (async (url) => {
        if (new URL(url).hostname === "login.microsoftonline.com") {
          tokenCalls += 1;
          return json({
            access_token: `token-${tokenCalls}`,
            expires_in: 3600,
          });
        }
        siteCalls += 1;
        return siteCalls === 1
          ? json({ error: { code: "InvalidAuthenticationToken" } }, 401)
          : json({ id: "site-id" });
      }) satisfies GraphFetch,
    });

    await expect(client.graphFetch("/sites/site-id")).resolves.toBeInstanceOf(
      Response,
    );
    expect(tokenCalls).toBe(2);
    expect(siteCalls).toBe(2);

    let alwaysUnauthorizedTokenCalls = 0;
    let alwaysUnauthorizedCalls = 0;
    const failing = createGraphClient({
      config: CONFIG,
      fetchImpl: (async (url) => {
        if (new URL(url).hostname === "login.microsoftonline.com") {
          alwaysUnauthorizedTokenCalls += 1;
          return json({ access_token: "token", expires_in: 3600 });
        }
        alwaysUnauthorizedCalls += 1;
        return json({ error: { code: "InvalidAuthenticationToken" } }, 401);
      }) satisfies GraphFetch,
    });

    await expect(failing.graphFetch("/sites/site-id")).rejects.toMatchObject({
      status: 401,
      code: "InvalidAuthenticationToken",
    });
    expect(alwaysUnauthorizedTokenCalls).toBe(2);
    expect(alwaysUnauthorizedCalls).toBe(2);
  });

  it("honours Retry-After on 429 and backs off on 5xx", async () => {
    const sleeps: number[] = [];
    let siteCalls = 0;
    const client = createGraphClient({
      config: CONFIG,
      retryBaseDelayMs: 100,
      maxRetries: 3,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      fetchImpl: (async (url) => {
        if (new URL(url).hostname === "login.microsoftonline.com") {
          return json({ access_token: "token", expires_in: 3600 });
        }
        siteCalls += 1;
        if (siteCalls === 1) {
          return json({}, 429, { "retry-after": "2" });
        }
        if (siteCalls === 2) return json({}, 503);
        if (siteCalls === 3) return json({}, 500);
        return json({ id: "site-id" });
      }) satisfies GraphFetch,
    });

    await client.graphFetch("/sites/site-id");
    expect(sleeps).toEqual([2000, 100, 200]);

    let failingCalls = 0;
    const failing = createGraphClient({
      config: CONFIG,
      retryBaseDelayMs: 100,
      maxRetries: 2,
      sleep: async () => undefined,
      fetchImpl: (async (url) => {
        if (new URL(url).hostname === "login.microsoftonline.com") {
          return json({ access_token: "token", expires_in: 3600 });
        }
        failingCalls += 1;
        return json({ error: { code: "serviceNotAvailable" } }, 503);
      }) satisfies GraphFetch,
    });

    await expect(failing.graphFetch("/sites/site-id")).rejects.toMatchObject({
      status: 503,
      code: "serviceNotAvailable",
    });
    expect(failingCalls).toBe(3);
  });

  it("exposes only status, Graph error code and request id", async () => {
    const client = createGraphClient({
      config: CONFIG,
      fetchImpl: (async (url) => {
        if (new URL(url).hostname === "login.microsoftonline.com") {
          return json({ access_token: "secret-token", expires_in: 3600 });
        }
        return json(
          {
            error: {
              code: "accessDenied",
              message: `No access to ${url} with client-secret-value`,
            },
          },
          403,
          { "request-id": "request-123" },
        );
      }) satisfies GraphFetch,
    });

    try {
      await client.graphFetch("/sites/site-id");
      throw new Error("Expected graphFetch to fail");
    } catch (error) {
      expect(error).toBeInstanceOf(GraphError);
      const graphError = error as GraphError;
      expect(graphError.status).toBe(403);
      expect(graphError.code).toBe("accessDenied");
      expect(graphError.requestId).toBe("request-123");
      expect(graphError.message).toContain("403");
      expect(graphError.message).toContain("accessDenied");
      expect(graphError.message).toContain("request-123");
      for (const secret of [
        "secret-token",
        "client-secret-value",
        "graph.microsoft.com",
        "https://",
      ]) {
        expect(graphError.message).not.toContain(secret);
      }
    }
  });

  it("times out without exposing the request URL", async () => {
    const client = createGraphClient({
      config: CONFIG,
      timeoutMs: 10,
      fetchImpl: (async (url, init) => {
        if (new URL(url).hostname === "login.microsoftonline.com") {
          return json({ access_token: "token", expires_in: 3600 });
        }
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          );
        });
      }) satisfies GraphFetch,
    });

    await expect(client.graphFetch("/sites/site-id")).rejects.toMatchObject({
      status: 0,
    });
    try {
      await client.graphFetch("/sites/site-id");
    } catch (error) {
      expect((error as Error).message).toMatch(/timeout/i);
      expect((error as Error).message).not.toContain("graph.microsoft.com");
    }
  });
});
