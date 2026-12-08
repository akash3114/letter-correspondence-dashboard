/*
 * Migrates verified-CLEAN LOCAL document originals to the configured
 * SharePoint/Graph drive. It is a dry run unless --execute is supplied.
 *
 *   npm run documents:migrate
 *   npm run documents:migrate -- --execute --manifest ./backups/documents.json
 *
 * The manifest never contains Graph URLs, credentials, tokens or local paths.
 * Local originals are never deleted. Run only after reviewing the dry-run.
 */
import "dotenv/config";

import { pathToFileURL } from "node:url";
import path from "node:path";

import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client";
import {
  migrateDocuments,
  type MigrationDatabase,
} from "../lib/documents/migration";
import { getDocumentStore } from "../lib/documents/store";

export const DEFAULT_DOCUMENT_MIGRATION_MANIFEST =
  "./backups/document-migration-manifest.json";

export type MigrationCommandArgs = {
  execute: boolean;
  help: boolean;
  manifestPath: string;
  limit?: number;
};

export function parseMigrationArgs(argv: string[]): MigrationCommandArgs {
  const parsed: MigrationCommandArgs = {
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
    } else if (value === "--limit") {
      const raw = argv[index + 1];
      if (!raw || !/^\d+$/.test(raw)) {
        throw new Error("--limit requires a non-negative integer.");
      }
      const limit = Number(raw);
      if (!Number.isSafeInteger(limit)) {
        throw new Error("--limit requires a non-negative integer.");
      }
      parsed.limit = limit;
      index += 1;
    } else {
      throw new Error(`Unknown option: ${value}`);
    }
  }

  return parsed;
}

function usage(): string {
  return [
    "Document migration (dry run by default)",
    "",
    "  npm run documents:migrate -- [--execute] [--manifest PATH] [--limit N]",
    "",
    "  --execute   upload and repoint documents; without it nothing is written",
    "  --manifest  resumable manifest path",
    `              (default ${DEFAULT_DOCUMENT_MIGRATION_MANIFEST})`,
    "  --limit     process at most N eligible documents",
  ].join("\n");
}

function createDatabase(): PrismaClient {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    throw new Error("DATABASE_URL must be set before migrating documents.");
  }
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
  });
}

async function main(): Promise<void> {
  const args = parseMigrationArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write(`${usage()}\n`);
    return;
  }

  const db = createDatabase();
  try {
    const summary = await migrateDocuments({
      dryRun: !args.execute,
      limit: args.limit,
      manifestPath: args.manifestPath,
      store: getDocumentStore("SHAREPOINT"),
      db: db as unknown as MigrationDatabase,
    });

    process.stdout.write(
      `${JSON.stringify(
        {
          dryRun: summary.dryRun,
          total: summary.total,
          planned: summary.planned,
          migrated: summary.migrated,
          resumed: summary.resumed,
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
      `${error instanceof Error ? error.message : "Document migration failed."}\n`,
    );
    process.exitCode = 1;
  });
}
