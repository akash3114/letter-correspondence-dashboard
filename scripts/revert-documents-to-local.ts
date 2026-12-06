/*
 * Reverts manifest-listed documents from SharePoint to LOCAL. It is a dry run
 * unless --execute is supplied, and it switches a document only after the
 * local original's SHA-256 matches the migration manifest.
 *
 *   npm run documents:revert
 *   npm run documents:revert -- --execute --manifest ./backups/documents.json
 *
 * The Graph item is not deleted. Local originals are authoritative.
 */
import "dotenv/config";

import path from "node:path";
import { pathToFileURL } from "node:url";

import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client";
import {
  revertDocumentsToLocal,
  type MigrationDatabase,
} from "../lib/documents/migration";

export const DEFAULT_DOCUMENT_MIGRATION_MANIFEST =
  "./backups/document-migration-manifest.json";

export type RevertCommandArgs = {
  execute: boolean;
  help: boolean;
  manifestPath: string;
};

export function parseRevertArgs(argv: string[]): RevertCommandArgs {
  const parsed: RevertCommandArgs = {
    execute: false,
    help: false,
    manifestPath: DEFAULT_DOCUMENT_MIGRATION_MANIFEST,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === "--execute") {
      parsed.execute = true;
    } else if (value === "--dry-run") {
      parsed.execute = false;
    } else if (value === "--help" || value === "-h") {
      parsed.help = true;
    } else if (value === "--manifest") {
      const manifest = argv[index + 1];
      if (!manifest || manifest.startsWith("-")) {
        throw new Error("--manifest requires a path.");
      }
      parsed.manifestPath = manifest;
      index += 1;
    } else {
      throw new Error(`Unknown option: ${value}`);
    }
  }

  return parsed;
}

function usage(): string {
  return [
    "Document rollback (dry run by default)",
    "",
    "  npm run documents:revert -- [--execute] [--manifest PATH]",
    "",
    "  --execute   switch verified documents back to LOCAL",
    "  --manifest  migration manifest path",
    `              (default ${DEFAULT_DOCUMENT_MIGRATION_MANIFEST})`,
  ].join("\n");
}

function createDatabase(): PrismaClient {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    throw new Error("DATABASE_URL must be set before reverting documents.");
  }
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
  });
}

async function main(): Promise<void> {
  const args = parseRevertArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write(`${usage()}\n`);
    return;
  }

  const db = createDatabase();
  try {
    const summary = await revertDocumentsToLocal({
      dryRun: !args.execute,
      manifestPath: args.manifestPath,
      db: db as unknown as MigrationDatabase,
    });

    process.stdout.write(
      `${JSON.stringify(
        {
          dryRun: summary.dryRun,
          total: summary.total,
          reverted: summary.reverted,
          wouldRevert: summary.wouldRevert,
          skipped: summary.skipped,
          failed: summary.failed,
        },
        null,
        2,
      )}\n`,
    );

    if (summary.failed > 0) process.exitCode = 1;
  } finally {
    await db.$disconnect();
  }
}

const entry = process.argv[1];
if (entry && pathToFileURL(path.resolve(entry)).href === import.meta.url) {
  main().catch((error: unknown) => {
    process.stderr.write(
      `${error instanceof Error ? error.message : "Document revert failed."}\n`,
    );
    process.exitCode = 1;
  });
}
