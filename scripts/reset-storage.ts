import "dotenv/config";

import {
  lstat,
  readdir,
  readFile,
  rmdir,
  rm,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const STORAGE_MANIFEST_VERSION = 1;
export const HEALTHCHECK_FILENAME = ".healthcheck";
const QUARANTINE_DIRNAME = ".quarantine";

export type StorageManifest = {
  version: typeof STORAGE_MANIFEST_VERSION;
  documentsRoot: string;
  stagingRoot: string;
  /** Local quarantine root, outside the documents root. */
  quarantineRoot: string;
  /** Relative document paths, including known `.quarantine/...` paths. */
  documents: string[];
  /** Relative staging paths. */
  staging: string[];
  /** Quarantine paths that belong to a Document row. */
  quarantineKnown: string[];
  /** Quarantine leftovers not referenced by any Document row; report only. */
  quarantineUnknown: string[];
};

export type StorageCleanupResult = {
  deleted: number;
  missing: number;
  failures: { path: string; error: string }[];
  unknownQuarantine: string[];
};

export type StorageRoots = {
  documentsRoot: string;
  stagingRoot: string;
  quarantineRoot: string;
};

function overlaps(first: string, second: string): boolean {
  const relative = path.relative(first, second);
  return (
    relative === "" ||
    (!relative.startsWith("..") && !path.isAbsolute(relative))
  );
}

/** Fail before any DB work if cleanup roots are unsafe. */
export function assertDistinctStorageRoots(roots: StorageRoots) {
  const [documents, staging, quarantine] = [
    path.resolve(roots.documentsRoot),
    path.resolve(roots.stagingRoot),
    path.resolve(roots.quarantineRoot),
  ];
  if (
    overlaps(documents, staging) ||
    overlaps(staging, documents) ||
    overlaps(documents, quarantine) ||
    overlaps(quarantine, documents) ||
    overlaps(staging, quarantine) ||
    overlaps(quarantine, staging)
  ) {
    throw new Error(
      "The documents, staging and quarantine roots must be separate, non-nested directories.",
    );
  }
}

export type StorageCleanupRun = {
  executed: boolean;
  manifest: StorageManifest;
  result?: StorageCleanupResult;
};

function isHealthcheck(segment: string) {
  return segment.toLowerCase() === HEALTHCHECK_FILENAME;
}

/**
 * Normalizes a manifest path to POSIX separators and rejects anything that
 * could escape a configured root, plus every `.healthcheck` sentinel.
 */
export function normalizeManifestPath(value: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error("Unsafe storage path: empty path.");
  }
  if (value.includes("\0")) {
    throw new Error("Unsafe storage path: NUL byte.");
  }

  const normalized = value.replace(/\\/g, "/");
  if (normalized.startsWith("/") || /^[A-Za-z]:/.test(normalized)) {
    throw new Error(`Unsafe storage path: ${value} is absolute.`);
  }

  const segments = normalized.split("/");
  for (const segment of segments) {
    if (!segment || segment === "." || segment === "..") {
      throw new Error(
        `Unsafe storage path: ${value} contains an empty, dot, or traversal segment.`,
      );
    }
    if (isHealthcheck(segment)) {
      throw new Error(`Unsafe storage path: ${value} targets .healthcheck.`);
    }
  }
  return segments.join("/");
}

export function resolveManifestPath(root: string, relative: string): string {
  const normalized = normalizeManifestPath(relative);
  const resolvedRoot = path.resolve(root);
  const fullPath = path.resolve(resolvedRoot, normalized);
  const relativeToRoot = path.relative(resolvedRoot, fullPath);
  if (
    relativeToRoot === "" ||
    relativeToRoot.startsWith("..") ||
    path.isAbsolute(relativeToRoot)
  ) {
    throw new Error(`Unsafe storage path: ${relative} escapes its root.`);
  }
  return fullPath;
}

async function listFilesRecursive(root: string): Promise<string[]> {
  const files: string[] = [];

  async function walk(directory: string, prefix: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }

    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (isHealthcheck(entry.name)) continue;
      if (entry.isDirectory()) {
        await walk(path.join(directory, entry.name), relative);
      } else if (entry.isFile()) {
        files.push(relative);
      }
    }
  }

  await walk(path.resolve(root), "");
  return files.sort();
}

/**
 * Reads the current filesystem and produces the post-commit cleanup manifest.
 * This function never deletes anything.
 */
export async function collectStorageManifest(input: {
  documentsRoot: string;
  stagingRoot: string;
  quarantineRoot?: string;
  documentPaths: readonly string[];
}): Promise<StorageManifest> {
  const documentsRoot = path.resolve(input.documentsRoot);
  const stagingRoot = path.resolve(input.stagingRoot);
  const quarantineRoot = path.resolve(
    input.quarantineRoot ??
      process.env.QUARANTINE_ROOT ??
      "./storage/quarantine",
  );
  assertDistinctStorageRoots({ documentsRoot, stagingRoot, quarantineRoot });

  const documents = [
    ...new Set(
      input.documentPaths.map((value) => {
        try {
          return normalizeManifestPath(value);
        } catch (error) {
          throw new Error(
            `Unsafe document storage path ${JSON.stringify(value)}: ${(error as Error).message}`,
          );
        }
      }),
    ),
  ].sort();
  const quarantineKnown = documents.filter((value) =>
    value.startsWith(`${QUARANTINE_DIRNAME}/`),
  );
  const quarantineFiles = await listFilesRecursive(quarantineRoot);
  const known = new Set(quarantineKnown);
  const quarantineUnknown = quarantineFiles
    .filter((value) => !known.has(`${QUARANTINE_DIRNAME}/${value}`))
    .map((value) => `${QUARANTINE_DIRNAME}/${value}`)
    .sort();
  const staging = await listFilesRecursive(stagingRoot);

  return {
    version: STORAGE_MANIFEST_VERSION,
    documentsRoot,
    stagingRoot,
    quarantineRoot,
    documents,
    staging,
    quarantineKnown,
    quarantineUnknown,
  };
}

export async function writeStorageManifest(
  manifestPath: string,
  manifest: StorageManifest,
): Promise<void> {
  await writeFile(
    path.resolve(manifestPath),
    `${JSON.stringify(manifest, null, 2)}\n`,
    "utf8",
  );
}

function assertStringArray(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    throw new Error(
      `Storage manifest field ${field} must be an array of strings.`,
    );
  }
  return value as string[];
}

export async function readStorageManifest(
  manifestPath: string,
): Promise<StorageManifest> {
  let raw: string;
  try {
    raw = await readFile(path.resolve(manifestPath), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new Error(`Storage manifest not found: ${manifestPath}`);
    }
    throw error;
  }

  const parsed = JSON.parse(raw) as Record<string, unknown>;
  if (parsed.version !== STORAGE_MANIFEST_VERSION) {
    throw new Error(
      `Unsupported storage manifest version: ${String(parsed.version)}`,
    );
  }
  if (
    typeof parsed.documentsRoot !== "string" ||
    typeof parsed.stagingRoot !== "string"
  ) {
    throw new Error("Storage manifest roots must be strings.");
  }

  return {
    version: STORAGE_MANIFEST_VERSION,
    documentsRoot: parsed.documentsRoot,
    stagingRoot: parsed.stagingRoot,
    quarantineRoot:
      typeof parsed.quarantineRoot === "string" && parsed.quarantineRoot.trim()
        ? parsed.quarantineRoot
        : path.join(parsed.documentsRoot, QUARANTINE_DIRNAME),
    documents: assertStringArray(parsed.documents, "documents"),
    staging: assertStringArray(parsed.staging, "staging"),
    quarantineKnown: assertStringArray(
      parsed.quarantineKnown,
      "quarantineKnown",
    ),
    quarantineUnknown: assertStringArray(
      parsed.quarantineUnknown,
      "quarantineUnknown",
    ),
  };
}

function assertRootsMatch(manifest: StorageManifest, roots: StorageRoots) {
  const documentsRoot = path.resolve(roots.documentsRoot);
  const stagingRoot = path.resolve(roots.stagingRoot);
  const quarantineRoot = path.resolve(roots.quarantineRoot);
  if (
    documentsRoot === stagingRoot ||
    documentsRoot === quarantineRoot ||
    stagingRoot === quarantineRoot ||
    documentsRoot !== path.resolve(manifest.documentsRoot) ||
    stagingRoot !== path.resolve(manifest.stagingRoot) ||
    quarantineRoot !== path.resolve(manifest.quarantineRoot)
  ) {
    throw new Error(
      "Storage manifest roots do not match the configured documents/staging/quarantine roots.",
    );
  }
  return { documentsRoot, stagingRoot, quarantineRoot };
}

type ResolvedEntry = {
  root: string;
  relative: string;
  fullPath: string;
};

function resolveManifestEntries(
  manifest: StorageManifest,
  roots: StorageRoots,
): {
  documents: ResolvedEntry[];
  staging: ResolvedEntry[];
  roots: StorageRoots;
} {
  const resolvedRoots = assertRootsMatch(manifest, roots);

  const resolveAll = (root: string, values: string[]): ResolvedEntry[] =>
    values.map((value) => ({
      root,
      relative: normalizeManifestPath(value),
      fullPath: resolveManifestPath(root, value),
    }));

  const resolveDocuments = (): ResolvedEntry[] =>
    manifest.documents.map((value) => {
      const relative = normalizeManifestPath(value);
      if (relative.startsWith(`${QUARANTINE_DIRNAME}/`)) {
        return {
          root: resolvedRoots.quarantineRoot,
          relative,
          fullPath: resolveManifestPath(
            resolvedRoots.quarantineRoot,
            relative.slice(QUARANTINE_DIRNAME.length + 1),
          ),
        };
      }
      return {
        root: resolvedRoots.documentsRoot,
        relative,
        fullPath: resolveManifestPath(resolvedRoots.documentsRoot, relative),
      };
    });

  return {
    documents: resolveDocuments(),
    staging: resolveAll(resolvedRoots.stagingRoot, manifest.staging),
    roots: resolvedRoots,
  };
}

async function pruneEmptyDirectories(root: string, startDirectory: string) {
  let directory = startDirectory;
  const resolvedRoot = path.resolve(root);
  while (directory !== resolvedRoot) {
    const relative = path.relative(resolvedRoot, directory);
    if (
      relative === "" ||
      relative.startsWith("..") ||
      path.isAbsolute(relative)
    ) {
      return;
    }
    try {
      await rmdir(directory);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENOENT" || code === "ENOTEMPTY" || code === "EPERM") {
        return;
      }
      throw error;
    }
    directory = path.dirname(directory);
  }
}

/**
 * Deletes exactly the files in the manifest after the database transaction has
 * committed. Every path is validated before the first deletion, so a tampered
 * entry aborts the whole cleanup. `.healthcheck` and unknown quarantine files
 * are never deleted.
 */
export async function cleanupStorageManifest(
  manifest: StorageManifest,
  roots: StorageRoots = {
    documentsRoot: manifest.documentsRoot,
    stagingRoot: manifest.stagingRoot,
    quarantineRoot: manifest.quarantineRoot,
  },
): Promise<StorageCleanupResult> {
  const entries = resolveManifestEntries(manifest, roots);
  const result: StorageCleanupResult = {
    deleted: 0,
    missing: 0,
    failures: [],
    unknownQuarantine: manifest.quarantineUnknown,
  };

  const deleteEntry = async (entry: ResolvedEntry) => {
    let information;
    try {
      information = await lstat(entry.fullPath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        result.missing += 1;
        return;
      }
      result.failures.push({
        path: entry.relative,
        error: (error as Error).message,
      });
      return;
    }

    if (!information.isFile()) {
      result.failures.push({
        path: entry.relative,
        error: "Refusing to delete a path that is not a regular file.",
      });
      return;
    }

    try {
      await rm(entry.fullPath, { force: true });
      result.deleted += 1;
      await pruneEmptyDirectories(entry.root, path.dirname(entry.fullPath));
    } catch (error) {
      result.failures.push({
        path: entry.relative,
        error: (error as Error).message,
      });
    }
  };

  for (const entry of entries.documents) await deleteEntry(entry);
  for (const entry of entries.staging) await deleteEntry(entry);

  return result;
}

export type StorageCleanupOptions = {
  log?: (message: string) => void;
};

function parseStorageArgs(argv: string[]) {
  let manifestPath: string | undefined;
  let documentsRoot: string | undefined;
  let stagingRoot: string | undefined;
  let quarantineRoot: string | undefined;
  let execute = false;

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    switch (argument) {
      case "--manifest":
        manifestPath = argv[++index];
        break;
      case "--documents-root":
        documentsRoot = argv[++index];
        break;
      case "--staging-root":
        stagingRoot = argv[++index];
        break;
      case "--quarantine-root":
        quarantineRoot = argv[++index];
        break;
      case "--execute":
        execute = true;
        break;
      default:
        throw new Error(`Unknown argument: ${argument}`);
    }
  }

  if (!manifestPath) {
    throw new Error("--manifest <path> is required.");
  }

  return {
    manifestPath,
    documentsRoot:
      documentsRoot ??
      path.resolve(process.env.DOCUMENTS_ROOT || "./storage/documents"),
    stagingRoot:
      stagingRoot ??
      path.resolve(process.env.STAGING_ROOT || "./storage/staging"),
    quarantineRoot:
      quarantineRoot ??
      path.resolve(process.env.QUARANTINE_ROOT || "./storage/quarantine"),
    execute,
  };
}

/** Dry-run by default; `--execute` is required to delete manifest files. */
export async function runStorageCleanup(
  argv: string[],
  options: StorageCleanupOptions = {},
): Promise<StorageCleanupRun> {
  const log = options.log ?? ((message) => console.log(message));
  const parsed = parseStorageArgs(argv);
  const manifest = await readStorageManifest(parsed.manifestPath);
  const entries = resolveManifestEntries(manifest, {
    documentsRoot: parsed.documentsRoot,
    stagingRoot: parsed.stagingRoot,
    quarantineRoot: parsed.quarantineRoot,
  });

  log(
    `Storage cleanup ${parsed.execute ? "execute" : "dry-run"}: ${entries.documents.length} document(s), ${entries.staging.length} staging file(s), ${manifest.quarantineUnknown.length} unknown quarantine file(s).`,
  );
  for (const unknown of manifest.quarantineUnknown) {
    log(`Unknown quarantine file (not deleted): ${unknown}`);
  }

  if (!parsed.execute) {
    return { executed: false, manifest };
  }

  const result = await cleanupStorageManifest(manifest, {
    documentsRoot: parsed.documentsRoot,
    stagingRoot: parsed.stagingRoot,
    quarantineRoot: parsed.quarantineRoot,
  });
  log(
    `Storage cleanup result: ${result.deleted} deleted, ${result.missing} already missing, ${result.failures.length} failure(s).`,
  );
  if (result.failures.length > 0) {
    throw new Error(
      `Storage cleanup had ${result.failures.length} failure(s); keep the manifest and retry.`,
    );
  }
  return { executed: true, manifest, result };
}

function isMainModule() {
  const entry = process.argv[1];
  return (
    Boolean(entry) &&
    pathToFileURL(path.resolve(entry)).href === import.meta.url
  );
}

if (isMainModule()) {
  runStorageCleanup(process.argv.slice(2)).catch((error: unknown) => {
    console.error(`[reset-storage] ${(error as Error).message}`);
    process.exitCode = 1;
  });
}
