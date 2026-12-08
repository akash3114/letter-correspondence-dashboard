import "server-only";

import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { open, readFile, stat } from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";

import { readGraphConfig, type GraphConfig } from "./graph-config";
import {
  GraphError,
  createGraphClient,
  type GraphClient,
  type GraphFetch,
} from "./graph-client";
import {
  assertSafeSharePointPath,
  assertSharePointDocumentPath,
  encodeGraphPath,
} from "./sharepoint-path";
import type {
  DocumentStore,
  DocumentStorePutInput,
  DocumentStoreStat,
} from "./store";

/** Graph simple upload is only used for small files. */
export const SIMPLE_UPLOAD_MAX_BYTES = 4 * 1024 * 1024;
/** Upload sessions must use a multiple of 320 KiB; 10 MiB is the project rule. */
export const UPLOAD_CHUNK_BYTES = 10 * 1024 * 1024;

const DEFAULT_TIMEOUT_MS = 60_000;

export type SharePointDocumentStore = DocumentStore & {
  readonly provider: "SHAREPOINT";
  findByStoragePath(storagePath: string): Promise<{ key: string } | null>;
  /** Deletes a disposable folder path. Used by the development smoke cleanup. */
  removeFolder(storagePath: string): Promise<void>;
};

export type SharePointStoreOptions = {
  config: GraphConfig;
  fetchImpl?: GraphFetch;
  timeoutMs?: number;
  maxRetries?: number;
  retryBaseDelayMs?: number;
  sleep?: (milliseconds: number) => Promise<void>;
  now?: () => number;
  simpleUploadMaxBytes?: number;
  chunkSizeBytes?: number;
};

async function hashFile(filePath: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(filePath)) {
    hash.update(Buffer.from(chunk));
  }
  return hash.digest("hex");
}

function encodedDrive(driveId: string): string {
  return `/drives/${encodeURIComponent(driveId)}`;
}

async function hashResponse(response: Response): Promise<string> {
  if (!response.body) {
    throw new Error("The SharePoint upload returned no content.");
  }
  const hash = createHash("sha256");
  const reader = response.body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      hash.update(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return hash.digest("hex");
}

function itemPath(driveId: string, itemId: string): string {
  assertItemId(itemId);
  return `${encodedDrive(driveId)}/items/${encodeURIComponent(itemId)}`;
}

function itemContentPath(driveId: string, itemId: string): string {
  return `${itemPath(driveId, itemId)}/content`;
}

function assertItemId(itemId: string): void {
  if (
    typeof itemId !== "string" ||
    itemId.length === 0 ||
    itemId === "." ||
    itemId === ".." ||
    /[\\/\u0000-\u001f\u007f]/.test(itemId)
  ) {
    throw new GraphError(0, "invalidItemId");
  }
}

function pathAddress(driveId: string, storagePath: string): string {
  return `${encodedDrive(driveId)}/root:/${encodeGraphPath(storagePath)}`;
}

function parseItemId(body: unknown): string | null {
  if (
    body &&
    typeof body === "object" &&
    "id" in body &&
    typeof body.id === "string" &&
    body.id.length > 0
  ) {
    return body.id;
  }
  return null;
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return (await response.json()) as unknown;
  } catch {
    return null;
  }
}

async function readLocalChunk(
  handle: FileHandle,
  offset: number,
  length: number,
): Promise<Buffer> {
  const buffer = Buffer.alloc(length);
  let read = 0;
  while (read < length) {
    const result = await handle.read(
      buffer,
      read,
      length - read,
      offset + read,
    );
    if (result.bytesRead <= 0) {
      throw new Error("The local upload ended before its reported size.");
    }
    read += result.bytesRead;
  }
  return buffer;
}

export function createSharePointDocumentStore(
  options: SharePointStoreOptions,
): SharePointDocumentStore {
  const config = options.config;
  const simpleUploadMaxBytes =
    options.simpleUploadMaxBytes ?? SIMPLE_UPLOAD_MAX_BYTES;
  const chunkSizeBytes = options.chunkSizeBytes ?? UPLOAD_CHUNK_BYTES;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const client: GraphClient = createGraphClient({
    config,
    fetchImpl: options.fetchImpl,
    timeoutMs,
    maxRetries: options.maxRetries,
    retryBaseDelayMs: options.retryBaseDelayMs,
    sleep: options.sleep,
    now: options.now,
  });

  function drivePath(storagePath: string): string {
    return pathAddress(config.driveId, storagePath);
  }

  async function resolveItemId(
    response: Response,
    storagePath: string,
  ): Promise<string> {
    const id = parseItemId(await readJson(response));
    if (id) return id;

    const item = await client.graphFetch(drivePath(storagePath), {
      method: "GET",
      headers: { accept: "application/json" },
    });
    const found = parseItemId(await readJson(item));
    if (!found) {
      throw new Error("The SharePoint upload returned no item id.");
    }
    return found;
  }

  async function ensureFolders(segments: readonly string[]): Promise<void> {
    const parents: string[] = [];
    for (const segment of segments) {
      const parent = parents.length > 0 ? parents.join("/") : null;
      const url =
        parent === null
          ? `${encodedDrive(config.driveId)}/root/children`
          : `${drivePath(parent)}:/children`;
      try {
        await client.graphFetch(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            name: segment,
            folder: {},
            "@microsoft.graph.conflictBehavior": "fail",
          }),
        });
      } catch (error) {
        // conflictBehavior=fail returns 409 when the folder already exists.
        if (!(error instanceof GraphError) || error.status !== 409) throw error;
      }
      parents.push(segment);
    }
  }

  async function simpleUpload(
    storagePath: string,
    localPath: string,
    sizeBytes: number,
  ): Promise<string> {
    const bytes = await readFile(localPath);
    const response = await client.graphFetch(
      `${drivePath(storagePath)}:/content?@microsoft.graph.conflictBehavior=fail`,
      {
        method: "PUT",
        headers: {
          "content-type": "application/octet-stream",
          "content-length": String(sizeBytes),
        },
        body: Uint8Array.from(bytes),
      },
    );
    return resolveItemId(response, storagePath);
  }

  async function sessionUpload(
    storagePath: string,
    localPath: string,
    sizeBytes: number,
  ): Promise<string> {
    const fileName = storagePath.split("/").at(-1)!;
    const session = await client.graphFetch(
      `${drivePath(storagePath)}:/createUploadSession`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          item: {
            "@microsoft.graph.conflictBehavior": "fail",
            name: fileName,
          },
        }),
      },
    );
    const body = (await readJson(session)) as { uploadUrl?: unknown } | null;
    if (
      !body ||
      typeof body.uploadUrl !== "string" ||
      body.uploadUrl.length === 0
    ) {
      throw new Error("The SharePoint upload session is invalid.");
    }

    const handle = await open(localPath, "r");
    let itemId: string | null = null;
    try {
      let offset = 0;
      while (offset < sizeBytes) {
        const length = Math.min(chunkSizeBytes, sizeBytes - offset);
        const chunk = await readLocalChunk(handle, offset, length);
        const response = await client.uploadSessionFetch(body.uploadUrl, {
          method: "PUT",
          headers: {
            "content-length": String(length),
            "content-range": `bytes ${offset}-${offset + length - 1}/${sizeBytes}`,
          },
          body: Uint8Array.from(chunk),
        });

        if (offset + length >= sizeBytes) {
          itemId = await resolveItemId(response, storagePath);
        }
        offset += length;
      }
    } finally {
      await handle.close();
    }

    if (!itemId) {
      throw new Error("The SharePoint upload session returned no item id.");
    }
    return itemId;
  }

  async function deleteItem(itemId: string): Promise<void> {
    try {
      await client.graphFetch(itemPath(config.driveId, itemId), {
        method: "DELETE",
      });
    } catch (error) {
      if (!(error instanceof GraphError) || error.status !== 404) throw error;
    }
  }

  return {
    provider: "SHAREPOINT",

    async put(input: DocumentStorePutInput): Promise<{ key: string }> {
      assertSharePointDocumentPath(input.storagePath);
      const localHash = await hashFile(input.localPath);
      if (localHash !== input.sha256.toLowerCase()) {
        throw new Error("The document failed SHA-256 verification.");
      }
      const fileStat = await stat(input.localPath);
      if (!fileStat.isFile() || fileStat.size === 0) {
        throw new Error("The local upload is empty or missing.");
      }

      const segments = input.storagePath.split("/");
      await ensureFolders(segments.slice(0, -1));

      const itemId =
        fileStat.size <= simpleUploadMaxBytes
          ? await simpleUpload(
              input.storagePath,
              input.localPath,
              fileStat.size,
            )
          : await sessionUpload(
              input.storagePath,
              input.localPath,
              fileStat.size,
            );

      const content = await client.graphFetch(
        itemContentPath(config.driveId, itemId),
        {
          method: "GET",
          headers: { accept: "application/octet-stream" },
        },
      );
      const remoteHash = await hashResponse(content);
      if (remoteHash !== localHash) {
        // Only the item just created by this upload is removed; pre-existing
        // items are protected by conflictBehavior=fail above.
        await deleteItem(itemId).catch(() => undefined);
        throw new Error("The SharePoint upload failed SHA-256 verification.");
      }

      return { key: itemId };
    },

    async open(key: string): Promise<ReadableStream<Uint8Array>> {
      const response = await client.graphFetch(
        itemContentPath(config.driveId, key),
        {
          method: "GET",
          headers: { accept: "application/octet-stream" },
        },
      );
      if (!response.body) {
        throw new Error("The SharePoint document returned no content.");
      }
      return response.body;
    },

    async stat(key: string): Promise<DocumentStoreStat | null> {
      try {
        const response = await client.graphFetch(
          `${itemPath(config.driveId, key)}?$select=size`,
          { method: "GET", headers: { accept: "application/json" } },
        );
        const body = (await readJson(response)) as { size?: unknown } | null;
        const sizeBytes = Number(body?.size);
        return Number.isSafeInteger(sizeBytes) && sizeBytes >= 0
          ? { sizeBytes }
          : null;
      } catch (error) {
        if (error instanceof GraphError && error.status === 404) return null;
        throw error;
      }
    },

    async remove(key: string): Promise<void> {
      await deleteItem(key);
    },

    async findByStoragePath(
      storagePath: string,
    ): Promise<{ key: string } | null> {
      assertSharePointDocumentPath(storagePath);
      try {
        const response = await client.graphFetch(drivePath(storagePath), {
          method: "GET",
          headers: { accept: "application/json" },
        });
        const id = parseItemId(await readJson(response));
        return id ? { key: id } : null;
      } catch (error) {
        if (error instanceof GraphError && error.status === 404) return null;
        throw error;
      }
    },

    async healthy(): Promise<boolean> {
      try {
        await client.getToken();
        await client.graphFetch(`/sites/${encodeURIComponent(config.siteId)}`, {
          method: "GET",
          headers: { accept: "application/json" },
        });
        await client.graphFetch(
          `/drives/${encodeURIComponent(config.driveId)}`,
          {
            method: "GET",
            headers: { accept: "application/json" },
          },
        );
        return true;
      } catch {
        return false;
      }
    },

    async removeFolder(storagePath: string): Promise<void> {
      assertSafeSharePointPath(storagePath);
      try {
        await client.graphFetch(drivePath(storagePath), { method: "DELETE" });
      } catch (error) {
        if (!(error instanceof GraphError) || error.status !== 404) throw error;
      }
    },
  };
}

let defaultStore: {
  config: GraphConfig;
  store: SharePointDocumentStore;
} | null = null;

function sameConfig(left: GraphConfig, right: GraphConfig): boolean {
  return (
    left.tenantId === right.tenantId &&
    left.clientId === right.clientId &&
    left.clientSecret === right.clientSecret &&
    left.siteId === right.siteId &&
    left.driveId === right.driveId
  );
}

function configuredStore(): SharePointDocumentStore {
  const config = readGraphConfig();
  if (!defaultStore || !sameConfig(defaultStore.config, config)) {
    defaultStore = {
      config,
      store: createSharePointDocumentStore({ config }),
    };
  }
  return defaultStore.store;
}

/**
 * Lazy environment-backed store. Construction never reads credentials, so the
 * provider can be reported without logging values; operations fail closed when
 * the Graph configuration is incomplete.
 */
export const sharepointDocumentStore: SharePointDocumentStore = {
  provider: "SHAREPOINT",
  put: (input) => configuredStore().put(input),
  open: (key) => configuredStore().open(key),
  stat: (key) => configuredStore().stat(key),
  remove: (key) => configuredStore().remove(key),
  findByStoragePath: (storagePath) =>
    configuredStore().findByStoragePath(storagePath),
  healthy: () => configuredStore().healthy(),
  removeFolder: (storagePath) => configuredStore().removeFolder(storagePath),
};
