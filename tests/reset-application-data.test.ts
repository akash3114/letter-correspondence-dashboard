import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import {
  assertConfirmationToken,
  assertTargetAllowed,
  assertTemporaryPassword,
  buildAssignmentPreview,
  createConfirmationToken,
  describeDatabaseTarget,
  parseResetArgs,
  runResetCommand,
  verifyBackupFile,
  type ExecuteResetInput,
  type ResetCounts,
  type ResetPreview,
  type ResetTransactionResult,
} from "@/scripts/reset-application-data";
import type { StorageManifest } from "@/scripts/reset-storage";

let root: string;
let backupFile: string;

const manifest: StorageManifest = {
  version: 1,
  documentsRoot: path.join("C:", "docs"),
  stagingRoot: path.join("C:", "staging"),
  quarantineRoot: path.join("C:", "quarantine"),
  documents: [],
  staging: [],
  quarantineKnown: [],
  quarantineUnknown: [],
};

const zeroCounts: ResetCounts = {
  users: 0,
  superAdmins: 0,
  activeSuperAdmins: 0,
  projectManagers: 0,
  hoUsers: 0,
  nonAdminUsersRequiringPasswordChange: 0,
  projects: 0,
  entities: 0,
  matters: 0,
  correspondence: 0,
  correspondenceReferences: 0,
  documents: 0,
  amountRevisions: 0,
  workflowEvents: 0,
  auditEvents: 0,
  workflowConfigVersions: 0,
  workflowInstances: 0,
  workflowTokens: 0,
  workflowStageDecisions: 0,
  workflowRoutingEvents: 0,
  workflowApprovals: 0,
  workflowApprovalTargets: 0,
  workflowConditions: 0,
  sessions: 0,
  scopeGrants: 0,
  projectGrants: 0,
  globalGrants: 0,
  customRoles: 0,
  departments: 0,
  claimTypes: 0,
  documentTypes: 0,
  statuses: 0,
  parties: 0,
  ageingBuckets: 0,
  roles: 0,
  statusTransitions: 0,
};

const preview: ResetPreview = {
  target: {
    host: "127.0.0.1",
    database: "letters_test",
    username: "letters_owner",
    isLocal: true,
    isProduction: false,
  },
  backup: {
    path: "backup.dump",
    sizeBytes: 10,
    sha256: "a".repeat(64),
    format: "custom",
    restoreListChecked: false,
  },
  confirmationToken: "TOKEN",
  counts: { ...zeroCounts, users: 4, projects: 28 },
  nonStandardProjectCodes: [],
  nonStandardEntityCodes: [],
  assignments: buildAssignmentPreview(),
  storageManifest: manifest,
};

function resetResult(): ResetTransactionResult {
  return {
    storageManifest: manifest,
    access: {
      projectManagers: 18,
      hoUsers: 1,
      projectGrants: 28,
      globalGrants: 1,
      usernames: [],
    },
    before: { counts: { ...zeroCounts, users: 4 } },
    after: { counts: { ...zeroCounts, users: 20 } },
  };
}

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "letters-reset-guards-"));
  backupFile = path.join(root, "letters.dump");
  await writeFile(backupFile, "verified backup contents");
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("reset argument parsing", () => {
  test("is dry-run by default and only executes with --execute", () => {
    const parsed = parseResetArgs(["--backup", backupFile]);
    expect(parsed.execute).toBe(false);
    expect(parsed.backupFile).toBe(backupFile);
    expect(parsed.adminUsername).toBe("admin");
    expect(parsed.allowRemote).toBe(false);
    expect(parsed.allowProduction).toBe(false);
    expect(parsed.allowActiveConnections).toBe(false);

    expect(parseResetArgs(["--backup", backupFile, "--execute"]).execute).toBe(
      true,
    );
    expect(
      parseResetArgs(["--backup", backupFile, "--allow-extra-projects"])
        .allowExtraProjects,
    ).toBe(true);
  });

  test("rejects unknown or incomplete arguments", () => {
    expect(() => parseResetArgs(["--nope"])).toThrow(/unknown/i);
    expect(() => parseResetArgs(["--backup"])).toThrow(/backup/i);
  });
});

describe("database target guards", () => {
  test("accepts a local non-production target", () => {
    const target = describeDatabaseTarget(
      "postgresql://letters_owner:secret@127.0.0.1:5432/letters_test",
    );
    expect(target).toMatchObject({
      host: "127.0.0.1",
      database: "letters_test",
      username: "letters_owner",
      isLocal: true,
      isProduction: false,
    });
    expect(() =>
      assertTargetAllowed(target, parseResetArgs(["--backup", backupFile])),
    ).not.toThrow();
  });

  test("refuses a remote target without both the explicit flag and change ticket", () => {
    const target = describeDatabaseTarget(
      "postgresql://letters_owner:secret@db.example.com:5432/letters",
    );
    const args = parseResetArgs(["--backup", backupFile]);
    expect(() => assertTargetAllowed(target, args)).toThrow(/remote/i);
    expect(() =>
      assertTargetAllowed(target, {
        ...args,
        allowRemote: true,
      }),
    ).toThrow(/change ticket/i);
    expect(() =>
      assertTargetAllowed(target, {
        ...args,
        allowRemote: true,
        changeTicket: "CHG-123",
      }),
    ).not.toThrow();
  });

  test("refuses a production-named target without both the explicit flag and change ticket", () => {
    const target = describeDatabaseTarget(
      "postgresql://letters_owner:secret@localhost:5432/letters_prod",
    );
    const args = parseResetArgs(["--backup", backupFile]);
    expect(target.isProduction).toBe(true);
    expect(() => assertTargetAllowed(target, args)).toThrow(/production/i);
    expect(() =>
      assertTargetAllowed(target, {
        ...args,
        allowProduction: true,
      }),
    ).toThrow(/change ticket/i);
    expect(() =>
      assertTargetAllowed(target, {
        ...args,
        allowProduction: true,
        changeTicket: "CHG-123",
      }),
    ).not.toThrow();
  });

  test("never runs as the append-only application role", () => {
    const target = describeDatabaseTarget(
      "postgresql://letters_app:secret@localhost:5432/letters",
    );
    expect(() =>
      assertTargetAllowed(target, parseResetArgs(["--backup", backupFile])),
    ).toThrow(/letters_app/i);
  });
});

describe("backup and confirmation guards", () => {
  test("requires a non-empty readable backup outside the storage roots", async () => {
    await expect(
      verifyBackupFile(path.join(root, "missing.dump"), {
        documentsRoot: path.join(root, "documents"),
        stagingRoot: path.join(root, "staging"),
      }),
    ).rejects.toThrow(/backup/i);

    const empty = path.join(root, "empty.dump");
    await writeFile(empty, "");
    await expect(
      verifyBackupFile(empty, {
        documentsRoot: path.join(root, "documents"),
        stagingRoot: path.join(root, "staging"),
      }),
    ).rejects.toThrow(/empty/i);

    const documentsRoot = path.join(root, "documents");
    const inside = path.join(documentsRoot, "backup.dump");
    await import("node:fs/promises").then(({ mkdir }) =>
      mkdir(documentsRoot, { recursive: true }),
    );
    await writeFile(inside, "backup");
    await expect(
      verifyBackupFile(inside, {
        documentsRoot,
        stagingRoot: path.join(root, "staging"),
      }),
    ).rejects.toThrow(/storage root/i);

    const verified = await verifyBackupFile(backupFile, {
      documentsRoot: path.join(root, "documents"),
      stagingRoot: path.join(root, "staging"),
    });
    expect(verified.sizeBytes).toBeGreaterThan(0);
    expect(verified.sha256).toMatch(/^[a-f0-9]{64}$/);
  });

  test("the token binds the database target and the backup content", () => {
    const first = createConfirmationToken(
      "postgresql://letters_owner@localhost:5432/letters",
      "a".repeat(64),
    );
    const second = createConfirmationToken(
      "postgresql://letters_owner@localhost:5432/letters",
      "b".repeat(64),
    );
    expect(first).toMatch(/^[A-F0-9]{16}$/);
    expect(second).not.toBe(first);

    expect(() =>
      assertConfirmationToken(
        { execute: false, confirmationToken: undefined },
        first,
      ),
    ).not.toThrow();
    expect(() =>
      assertConfirmationToken(
        { execute: true, confirmationToken: undefined },
        first,
      ),
    ).toThrow(/confirmation/i);
    expect(() =>
      assertConfirmationToken(
        { execute: true, confirmationToken: "WRONG" },
        first,
      ),
    ).toThrow(/confirmation/i);
    expect(() =>
      assertConfirmationToken(
        { execute: true, confirmationToken: first },
        first,
      ),
    ).not.toThrow();
  });

  test("validates the temporary password without echoing it", () => {
    expect(() => assertTemporaryPassword("short")).toThrow(/at least 12/);
    expect(() =>
      assertTemporaryPassword("a valid temporary password"),
    ).not.toThrow();
    expect(() => assertTemporaryPassword("")).toThrow();
  });
});

describe("assignment preview", () => {
  test("contains 18 accounts, 28 grants and one HO without any secret", () => {
    const preview = buildAssignmentPreview();
    expect(preview.projectManagers).toHaveLength(18);
    expect(preview.grants).toBe(28);
    expect(preview.ho).toMatchObject({
      username: "laxmikhilnani.os",
      displayName: "Laxmi Khilnani",
    });
    expect(JSON.stringify(preview)).not.toMatch(/password|hash/i);
  });
});

describe("reset command", () => {
  test("dry-run never calls the reset transaction, cleanup, or password prompt", async () => {
    const executeReset = vi.fn();
    const cleanupStorage = vi.fn();
    const resolveTemporaryPassword = vi.fn();
    const buildPreview = vi.fn(async () => preview);
    const writeManifest = vi.fn();

    const result = await runResetCommand(
      ["--backup", backupFile, "--manifest", path.join(root, "manifest.json")],
      {
        databaseUrl:
          "postgresql://letters_owner:secret@127.0.0.1:5432/letters_test",
        buildPreview,
        executeReset,
        cleanupStorage,
        resolveTemporaryPassword,
        writeManifest,
        log: () => {},
      },
    );

    expect(result.executed).toBe(false);
    expect(buildPreview).toHaveBeenCalledOnce();
    expect(executeReset).not.toHaveBeenCalled();
    expect(cleanupStorage).not.toHaveBeenCalled();
    expect(resolveTemporaryPassword).not.toHaveBeenCalled();
    expect(writeManifest).not.toHaveBeenCalled();
  });

  test("--execute refuses to start without the dry-run confirmation token", async () => {
    const executeReset = vi.fn();
    const result = runResetCommand(["--backup", backupFile, "--execute"], {
      databaseUrl:
        "postgresql://letters_owner:secret@127.0.0.1:5432/letters_test",
      buildPreview: vi.fn(async () => preview),
      executeReset,
      cleanupStorage: vi.fn(),
      resolveTemporaryPassword: vi.fn(async () => "a valid temporary password"),
      writeManifest: vi.fn(),
      log: () => {},
    });

    await expect(result).rejects.toThrow(/confirmation/i);
    expect(executeReset).not.toHaveBeenCalled();
  });

  test("--execute runs the reset and only then writes the manifest and cleans files", async () => {
    const events: string[] = [];
    const executeReset = vi.fn(async (input: ExecuteResetInput) => {
      void input;
      events.push("execute");
      return resetResult();
    });
    const writeManifest = vi.fn(async () => {
      events.push("manifest");
    });
    const cleanupStorage = vi.fn(async () => {
      events.push("cleanup");
      return {
        deleted: 2,
        missing: 0,
        failures: [],
        unknownQuarantine: [],
      };
    });
    const backup = await verifyBackupFile(backupFile, {
      documentsRoot: path.join(root, "documents"),
      stagingRoot: path.join(root, "staging"),
    });
    const token = createConfirmationToken(
      "postgresql://letters_owner:secret@127.0.0.1:5432/letters_test",
      backup.sha256,
    );

    const result = await runResetCommand(
      [
        "--backup",
        backupFile,
        "--execute",
        "--confirmation-token",
        token,
        "--manifest",
        path.join(root, "manifest.json"),
      ],
      {
        databaseUrl:
          "postgresql://letters_owner:secret@127.0.0.1:5432/letters_test",
        buildPreview: vi.fn(async () => preview),
        executeReset,
        cleanupStorage,
        resolveTemporaryPassword: vi.fn(
          async () => "a valid temporary password",
        ),
        writeManifest,
        log: () => {},
      },
    );

    expect(result.executed).toBe(true);
    expect(events).toEqual(["execute", "manifest", "cleanup"]);
    expect(executeReset).toHaveBeenCalledOnce();
    const call = executeReset.mock.calls[0][0];
    expect(call.temporaryPassword).toBe("a valid temporary password");
  });

  test("a failed reset never writes a manifest or deletes files", async () => {
    const writeManifest = vi.fn();
    const cleanupStorage = vi.fn();
    const backup = await verifyBackupFile(backupFile, {
      documentsRoot: path.join(root, "documents"),
      stagingRoot: path.join(root, "staging"),
    });
    const token = createConfirmationToken(
      "postgresql://letters_owner:secret@127.0.0.1:5432/letters_test",
      backup.sha256,
    );

    await expect(
      runResetCommand(
        [
          "--backup",
          backupFile,
          "--execute",
          "--confirmation-token",
          token,
          "--manifest",
          path.join(root, "manifest.json"),
        ],
        {
          databaseUrl:
            "postgresql://letters_owner:secret@127.0.0.1:5432/letters_test",
          buildPreview: vi.fn(async () => preview),
          executeReset: vi.fn(async () => {
            throw new Error("transaction failed");
          }),
          cleanupStorage,
          resolveTemporaryPassword: vi.fn(
            async () => "a valid temporary password",
          ),
          writeManifest,
          log: () => {},
        },
      ),
    ).rejects.toThrow(/transaction failed/);
    expect(writeManifest).not.toHaveBeenCalled();
    expect(cleanupStorage).not.toHaveBeenCalled();
  });
});
