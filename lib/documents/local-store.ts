import "server-only";

import { createHash, randomUUID } from "node:crypto";
import { constants as fsConstants, createReadStream, statSync } from "node:fs";
import { copyFile, mkdir, open, rm, stat } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import type {
  DocumentStore,
  DocumentStorePutInput,
  DocumentStoreStat,
} from "./store";

export const QUARANTINE_DIRNAME = ".quarantine";
const SENTINEL_FILENAME = ".healthcheck";

function readEnv(name: string): string | undefined {
  return /*turbopackIgnore: true*/ process.env[name]?.trim() || undefined;
}

export function getDocumentsRoot(): string {
  return path.resolve(readEnv("DOCUMENTS_ROOT") || "./storage/documents");
}

/**
 * Quarantine is deliberately outside DOCUMENTS_ROOT so a SharePoint-backed
 * document library never receives infected files.
 */
export function getQuarantineRoot(): string {
  const root = path.resolve(
    readEnv("QUARANTINE_ROOT") || "./storage/quarantine",
  );
  const documentsRoot = getDocumentsRoot();
  if (
    root === documentsRoot ||
    isInside(documentsRoot, root) ||
    isInside(root, documentsRoot)
  ) {
    throw new Error("QUARANTINE_ROOT must be outside the documents root.");
  }
  return root;
}

export function isInside(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return (
    relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative)
  );
}

/** Accepts only paths strictly inside the documents root. */
export function resolveInsideRoot(storagePath: string): string {
  const root = getDocumentsRoot();
  const fullPath = path.resolve(root, storagePath);

  if (!isInside(root, fullPath)) {
    throw new Error("Document path escapes the documents root.");
  }

  return fullPath;
}

export function isQuarantineRelative(storagePath: string): boolean {
  const normalized = path.posix.normalize(storagePath.replace(/\\/g, "/"));
  return (
    normalized === QUARANTINE_DIRNAME ||
    normalized.startsWith(`${QUARANTINE_DIRNAME}/`)
  );
}

/**
 * Quarantine keys carry the `.quarantine/` marker but resolve against the
 * separate quarantine root, never the document library.
 */
export function resolveQuarantinePath(storagePath: string): string {
  const normalized = storagePath.replace(/\\/g, "/");
  const [marker, ...rest] = normalized.split("/");
  const relative = rest.join("/");

  if (marker !== QUARANTINE_DIRNAME || !relative) {
    throw new Error("Document path is not in quarantine.");
  }

  const root = getQuarantineRoot();
  const fullPath = path.resolve(root, relative);
  if (!isInside(root, fullPath)) {
    throw new Error("Document path escapes the quarantine folder.");
  }

  return fullPath;
}

function resolveDocumentPath(key: string): string {
  if (isQuarantineRelative(key)) {
    throw new Error("Quarantine paths are outside the document store.");
  }
  return resolveInsideRoot(key);
}

async function hashFile(filePath: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(filePath)) {
    hash.update(Buffer.from(chunk));
  }
  return hash.digest("hex");
}

async function verifyHash(filePath: string, expected: string): Promise<void> {
  if ((await hashFile(filePath)) !== expected) {
    throw new Error("The document failed SHA-256 verification.");
  }
}

/**
 * Local-filesystem implementation of DocumentStore. It owns the documents
 * root only; staging and quarantine remain separate roots.
 */
export const localDocumentStore: DocumentStore = {
  provider: "LOCAL",

  async put(input: DocumentStorePutInput): Promise<{ key: string }> {
    const finalPath = resolveDocumentPath(input.storagePath);
    await verifyHash(input.localPath, input.sha256);
    await mkdir(path.dirname(finalPath), { recursive: true });

    const tempCopyPath = `${finalPath}.${randomUUID()}.tmp`;
    let createdFinal = false;
    try {
      await copyFile(input.localPath, tempCopyPath, fsConstants.COPYFILE_EXCL);
      await verifyHash(tempCopyPath, input.sha256);

      // "wx" atomically refuses to overwrite an existing document (FR-037).
      const placeholder = await open(finalPath, "wx");
      createdFinal = true;
      await placeholder.close();

      await copyFile(tempCopyPath, finalPath);
      await verifyHash(finalPath, input.sha256);
    } catch (error) {
      if (createdFinal) {
        await rm(finalPath, { force: true }).catch(() => undefined);
      }
      throw error;
    } finally {
      await rm(tempCopyPath, { force: true }).catch(() => undefined);
    }

    return { key: input.storagePath };
  },

  async open(key: string): Promise<ReadableStream<Uint8Array>> {
    const fullPath = resolveDocumentPath(key);
    return Readable.toWeb(
      createReadStream(fullPath),
    ) as ReadableStream<Uint8Array>;
  },

  async stat(key: string): Promise<DocumentStoreStat | null> {
    try {
      const information = await stat(resolveDocumentPath(key));
      return information.isFile() ? { sizeBytes: information.size } : null;
    } catch {
      return null;
    }
  },

  async remove(key: string): Promise<void> {
    await rm(resolveDocumentPath(key), { force: true });
  },

  async findByStoragePath(key: string): Promise<{ key: string } | null> {
    try {
      const information = await stat(resolveDocumentPath(key));
      return information.isFile() ? { key } : null;
    } catch {
      return null;
    }
  },

  async healthy(): Promise<boolean> {
    try {
      return statSync(
        path.join(getDocumentsRoot(), SENTINEL_FILENAME),
      ).isFile();
    } catch {
      return false;
    }
  },
};
