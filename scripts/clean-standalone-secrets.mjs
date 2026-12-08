/*
 * Standalone tracing follows dynamic filesystem access in the local document
 * store, so it can copy project-root files into `.next/standalone`. Next also
 * copies the loaded `.env` files there. Deployment artifacts must never carry
 * local credentials or uploaded documents, so the post-build step removes those
 * copies from the generated standalone directory only.
 */
import { lstat, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const DEFAULT_STANDALONE = path.resolve(process.cwd(), ".next", "standalone");

const SECRET_FILE =
  /^(?:\.env(?:\.(?:local|production|development|test|staging))?(?:\.local)?|sharepoint_creds\.md|microsoft_graph_creds\.md|.*[-_]creds\.md|.*[-_]credentials\.md|.*\.secret|.*\.secrets)$/i;
const TEMPLATE_FILE =
  /^(?:.*[-_]creds\.example\.md|.*[-_]credentials\.example\.md|.*\.example\.secret|.*\.example\.secrets)$/i;

export async function cleanStandaloneSecrets(directory = DEFAULT_STANDALONE) {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "ENOENT"
    ) {
      return;
    }
    throw error;
  }

  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      await cleanStandaloneSecrets(fullPath);
    } else if (
      (entry.isFile() || entry.isSymbolicLink()) &&
      SECRET_FILE.test(entry.name) &&
      !TEMPLATE_FILE.test(entry.name)
    ) {
      await lstat(fullPath);
      await rm(fullPath, { force: true });
    }
  }
}

const entry = process.argv[1];
if (entry && pathToFileURL(path.resolve(entry)).href === import.meta.url) {
  await cleanStandaloneSecrets();
}
