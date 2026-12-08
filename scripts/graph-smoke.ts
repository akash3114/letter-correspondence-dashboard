/*
 * Development-only Microsoft Graph smoke test. It performs a read-only spike,
 * uploads one tiny generated PDF under a disposable synthetic
 * entity/project/matter path, verifies the bytes by hash, downloads them again,
 * and deletes only the generated item and the synthetic folders.
 *
 * It never prints Microsoft IDs, URLs, tokens, secrets, tenant details or the
 * credential file. Run with:
 *
 *   npm run graph:smoke
 */
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import {
  GraphConfigError,
  readGraphConfig,
  type GraphConfig,
} from "../lib/documents/graph-config";
import { GraphError } from "../lib/documents/graph-client";
import { buildSharePointStoragePath } from "../lib/documents/sharepoint-path";
import {
  createSharePointDocumentStore,
  type SharePointDocumentStore,
} from "../lib/documents/sharepoint-store";
import { runGraphSpike } from "./graph-spike";

/** Local development keys map to the generic application variables. */
export const DEVELOPMENT_GRAPH_KEYS = {
  GRAPH_TENANT_ID: "MICROSOFT_TENANT_ID",
  GRAPH_CLIENT_ID: "GRAPH_APPLICATION_CLIENT_ID",
  GRAPH_CLIENT_SECRET: "GRAPH_CLIENT_SECRET_VALUE",
  GRAPH_SITE_ID: "SHAREPOINT_SITE_ID",
  GRAPH_DRIVE_ID: "DEV_SHAREPOINT_DRIVE_ID",
} as const;

const VALUE_KEYS = Object.values(DEVELOPMENT_GRAPH_KEYS);

function cleanKey(raw: string): string {
  return raw
    .replace(/^\s*[-*]\s*/, "")
    .replace(/[*`]/g, "")
    .trim();
}

function cleanValue(raw: string): string {
  let value = raw.trim();
  if (value.endsWith("|")) value = value.slice(0, -1).trim();
  value = value.replace(/^`+/, "").replace(/`+$/, "");
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1);
  }
  return value.trim();
}

/**
 * Reads only the approved development values. PRODUCTION_SHAREPOINT_DRIVE_ID
 * is deliberately never consulted. Values are returned to the caller and are
 * never logged, asserted or written anywhere.
 */
export function parseDevelopmentGraphCredentialFile(
  contents: string,
): Record<string, string> {
  const values: Record<string, string> = {};

  for (const rawLine of contents.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    let key = "";
    let value = "";
    if (line.includes("|")) {
      const cells = line
        .split("|")
        .map((cell) => cell.trim())
        .filter((cell) => cell.length > 0);
      if (cells.length >= 2) {
        key = cleanKey(cells[0]);
        value = cleanValue(cells.slice(1).join("|"));
      }
    } else {
      const match =
        /^[-*]?\s*[`*]{0,2}([A-Za-z][A-Za-z0-9_]*)[`*]{0,2}\s*[:=]\s*(.+)$/.exec(
          line,
        );
      if (match) {
        key = cleanKey(match[1]);
        value = cleanValue(match[2]);
      }
    }

    if (VALUE_KEYS.includes(key as (typeof VALUE_KEYS)[number]) && value) {
      values[key] = value;
    }
  }

  return values;
}

/**
 * Loads the file's development values into the generic Graph environment.
 * Only the test runner / smoke script calls this; application code never reads
 * the credential file.
 */
export function loadDevelopmentGraphEnvironment(
  filePath = path.resolve(process.cwd(), "sharepoint_creds.md"),
): Record<string, string> {
  let contents: string;
  try {
    contents = readFileSync(filePath, "utf8");
  } catch {
    throw new Error(
      "The local development Graph credential file is not available.",
    );
  }

  const values = parseDevelopmentGraphCredentialFile(contents);
  const missing = Object.entries(DEVELOPMENT_GRAPH_KEYS)
    .filter(([, sourceKey]) => !values[sourceKey])
    .map(([graphKey]) => graphKey);
  if (missing.length > 0) {
    throw new Error(
      `Missing development Graph credential keys: ${missing.join(", ")}.`,
    );
  }

  return Object.fromEntries(
    Object.entries(DEVELOPMENT_GRAPH_KEYS).map(([graphKey, sourceKey]) => [
      graphKey,
      values[sourceKey],
    ]),
  );
}

export function loadDevelopmentGraphConfig(
  filePath = path.resolve(process.cwd(), "sharepoint_creds.md"),
): GraphConfig {
  return readGraphConfig(loadDevelopmentGraphEnvironment(filePath));
}

export type SanitizedSmokeError = {
  status: number;
  code?: string;
  requestId?: string;
  message: string;
};

export type GraphSmokeResult = {
  ok: boolean;
  stage:
    | "spike"
    | "healthy"
    | "upload"
    | "stat"
    | "read"
    | "download"
    | "cleanup"
    | "done";
  readOnlySpike: {
    ok: boolean;
    authenticated: boolean;
    tokenStatus: number | null;
    siteStatus: number | null;
    driveStatus: number | null;
    rootChildrenStatus: number | null;
  };
  healthy: boolean | null;
  uploadStatus: "not-run" | "uploaded" | "failed";
  sizeBytes: number | null;
  localSha256: string | null;
  readBackSha256: string | null;
  downloadSha256: string | null;
  hashesMatch: boolean | null;
  cleanupAttempted: boolean;
  cleanup: {
    itemRemoved: boolean;
    folderRemoved: boolean;
    entityFolderRemoved: boolean;
  };
  error: SanitizedSmokeError | null;
};

function sanitizedError(error: unknown): SanitizedSmokeError {
  if (error instanceof GraphError) {
    return {
      status: error.status,
      ...(error.code ? { code: error.code } : {}),
      ...(error.requestId ? { requestId: error.requestId } : {}),
      message: error.message,
    };
  }
  return { status: 0, code: "internal", message: "Graph smoke failed." };
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

async function hashFile(filePath: string): Promise<string> {
  const hash = createHash("sha256");
  hash.update(await readFile(filePath));
  return hash.digest("hex");
}

async function collect(stream: ReadableStream<Uint8Array>): Promise<Buffer> {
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

function emptyResult(): GraphSmokeResult {
  return {
    ok: false,
    stage: "spike",
    readOnlySpike: {
      ok: false,
      authenticated: false,
      tokenStatus: null,
      siteStatus: null,
      driveStatus: null,
      rootChildrenStatus: null,
    },
    healthy: null,
    uploadStatus: "not-run",
    sizeBytes: null,
    localSha256: null,
    readBackSha256: null,
    downloadSha256: null,
    hashesMatch: null,
    cleanupAttempted: false,
    cleanup: {
      itemRemoved: false,
      folderRemoved: false,
      entityFolderRemoved: false,
    },
    error: null,
  };
}

/**
 * Runs the development smoke. The returned object contains only sanitized
 * statuses, sizes and hashes; never IDs, paths, URLs, tokens or secrets.
 */
export async function runDevelopmentGraphSmoke(
  config: GraphConfig,
  options: { store?: SharePointDocumentStore } = {},
): Promise<GraphSmokeResult> {
  const result = emptyResult();
  const spike = await runGraphSpike(config);
  result.readOnlySpike = {
    ok: spike.ok,
    authenticated: spike.authenticated,
    tokenStatus: spike.tokenStatus,
    siteStatus: spike.siteStatus,
    driveStatus: spike.driveStatus,
    rootChildrenStatus: spike.rootChildrenStatus,
  };

  if (spike.failedStep === "token" || spike.failedStep === "site") {
    result.stage = "spike";
    result.error = {
      status: spike.blockedStatus ?? spike.tokenStatus ?? 0,
      code: spike.error ?? spike.failedStep,
      message: `Microsoft Graph read-only spike failed at ${spike.failedStep}.`,
    };
    return result;
  }

  const store = options.store ?? createSharePointDocumentStore({ config });
  const healthy = await store.healthy();
  result.healthy = healthy;
  if (!healthy) {
    result.stage = "healthy";
    result.error = {
      status: spike.blockedStatus ?? spike.driveStatus ?? spike.siteStatus ?? 0,
      code: "unhealthy",
      message: "Microsoft Graph token/site/drive health check failed.",
    };
    return result;
  }

  // Both folders are unique to this run, so cleanup can never touch a real
  // entity or project folder.
  const entityCode = `GRAPH-SMOKE-ENTITY-${randomUUID()}`;
  const projectCode = `GRAPH-SMOKE-${randomUUID()}`;
  const matterId = randomUUID();
  const fileName = `smoke-${Date.now()}.pdf`;
  const storagePath = buildSharePointStoragePath({
    entityCode,
    projectCode,
    matterId,
    fileName,
  });
  const entityFolder = entityCode;
  const projectFolder = `${entityCode}/${projectCode}`;
  const bytes = Buffer.from(
    "%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<<>>\n%%EOF\n",
    "latin1",
  );
  const localSha256 = sha256(bytes);
  result.localSha256 = localSha256;

  const workingDirectory = await mkdtemp(
    path.join(tmpdir(), "letters-graph-smoke-"),
  );
  const localPath = path.join(workingDirectory, "smoke.pdf");
  const downloadPath = path.join(workingDirectory, "downloaded.pdf");
  await writeFile(localPath, bytes);

  let itemKey: string | null = null;
  result.cleanupAttempted = true;

  try {
    result.stage = "upload";
    const uploaded = await store.put({
      localPath,
      storagePath,
      sha256: localSha256,
    });
    itemKey = uploaded.key;
    result.uploadStatus = "uploaded";

    result.stage = "stat";
    const info = await store.stat(itemKey);
    if (!info || info.sizeBytes !== bytes.length) {
      throw new Error("The uploaded document size did not match.");
    }
    result.sizeBytes = info.sizeBytes;

    result.stage = "read";
    const readBack = await collect(await store.open(itemKey));
    result.readBackSha256 = sha256(readBack);

    result.stage = "download";
    await writeFile(downloadPath, readBack);
    result.downloadSha256 = await hashFile(downloadPath);

    result.hashesMatch =
      result.localSha256 === result.readBackSha256 &&
      result.localSha256 === result.downloadSha256;
    if (!result.hashesMatch) {
      throw new Error("The downloaded document hash did not match.");
    }

    result.stage = "done";
    result.ok = true;
  } catch (error) {
    if (result.stage === "upload") result.uploadStatus = "failed";
    result.error = sanitizedError(error);
    result.stage = result.stage === "done" ? "upload" : result.stage;
  } finally {
    // Only the generated item and the unique synthetic entity/project folders
    // are removed.
    if (itemKey) {
      try {
        await store.remove(itemKey);
        result.cleanup.itemRemoved = true;
      } catch (error) {
        result.error ??= sanitizedError(error);
      }
    }
    try {
      await store.removeFolder(projectFolder);
      result.cleanup.folderRemoved = true;
    } catch (error) {
      result.error ??= sanitizedError(error);
    }
    try {
      await store.removeFolder(entityFolder);
      result.cleanup.entityFolderRemoved = true;
    } catch (error) {
      result.error ??= sanitizedError(error);
    }
    await rm(workingDirectory, { recursive: true, force: true }).catch(
      () => undefined,
    );
  }

  if (
    !result.cleanup.itemRemoved ||
    !result.cleanup.folderRemoved ||
    !result.cleanup.entityFolderRemoved
  ) {
    result.ok = false;
    if (result.stage === "done") result.stage = "cleanup";
  }

  return result;
}

async function main(): Promise<void> {
  let config: GraphConfig;
  try {
    config = loadDevelopmentGraphConfig();
  } catch (error) {
    if (error instanceof GraphConfigError) {
      console.error(error.message);
    } else {
      console.error(
        "Development Microsoft Graph credentials are unavailable (values not printed).",
      );
    }
    process.exitCode = 1;
    return;
  }

  const result = await runDevelopmentGraphSmoke(config);
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exitCode = 1;
}

const entry = process.argv[1];
if (entry && pathToFileURL(path.resolve(entry)).href === import.meta.url) {
  main().catch(() => {
    console.error("Graph smoke failed (sanitized).");
    process.exitCode = 1;
  });
}
