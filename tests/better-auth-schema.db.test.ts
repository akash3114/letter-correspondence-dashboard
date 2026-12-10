import { randomUUID } from "node:crypto";
import { afterAll, expect, test } from "vitest";

import type { Prisma } from "@/generated/prisma/client";
import {
  HO_ACCOUNT,
  PROJECT_MANAGER_ACCOUNTS,
} from "@/prisma/seed/assignments";
import { seedAccess } from "@/prisma/seed/access";
import { seedWith } from "@/prisma/seed/seed";
import { db } from "./support/test-db";

/**
 * The 17 foreign keys that referenced "User"("id") before Phase 6. They are
 * identity and history contracts and must survive the additive migration
 * byte-for-byte; Account_userId_fkey is the only permitted addition.
 */
const EXISTING_USER_FOREIGN_KEYS = [
  "UserScopeGrant_userId_fkey",
  "Session_userId_fkey",
  "Matter_ownerUserId_fkey",
  "Matter_hoHandlerUserId_fkey",
  "Matter_createdBy_fkey",
  "Matter_updatedBy_fkey",
  "Correspondence_createdBy_fkey",
  "Document_uploadedBy_fkey",
  "AmountRevision_userId_fkey",
  "WorkflowEvent_userId_fkey",
  "AuditEvent_userId_fkey",
  "WorkflowConfigVersion_createdBy_fkey",
  "WorkflowConfigVersion_publishedBy_fkey",
  "WorkflowApprovalTarget_userId_fkey",
  "WorkflowApproval_userId_fkey",
  "WorkflowStageDecision_userId_fkey",
  "WorkflowRoutingEvent_userId_fkey",
] as const;

type ColumnRow = {
  table_name: string;
  column_name: string;
  is_nullable: string;
  column_default: string | null;
};

type ForeignKeyRow = {
  conname: string;
  confdeltype: string;
  confupdtype: string;
};

afterAll(async () => {
  await db.$disconnect();
});

test("User and Session carry the additive Better Auth mapping columns", async () => {
  const columns = await db.$queryRaw<ColumnRow[]>`
    SELECT table_name, column_name, is_nullable, column_default
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name IN ('User', 'Session')
  `;

  const column = (table: string, name: string) =>
    columns.find((row) => row.table_name === table && row.column_name === name);

  expect(column("User", "authEmail")).toMatchObject({
    is_nullable: "YES",
  });
  expect(column("User", "emailVerified")).toMatchObject({
    is_nullable: "NO",
  });
  expect(column("User", "emailVerified")?.column_default).toMatch(/false/i);
  expect(column("User", "image")).toMatchObject({ is_nullable: "YES" });
  expect(column("User", "createdAt")).toMatchObject({
    is_nullable: "NO",
  });
  expect(column("User", "createdAt")?.column_default).toMatch(
    /CURRENT_TIMESTAMP|now\(\)/i,
  );
  expect(column("User", "updatedAt")).toMatchObject({
    is_nullable: "NO",
  });

  expect(column("Session", "token")).toMatchObject({
    is_nullable: "NO",
  });
  expect(column("Session", "createdAt")).toMatchObject({
    is_nullable: "NO",
  });
  expect(column("Session", "updatedAt")).toMatchObject({
    is_nullable: "NO",
  });
});

test("the Entra SSO columns, index and enum are additive", async () => {
  const columns = await db.$queryRaw<ColumnRow[]>`
    SELECT table_name, column_name, is_nullable, column_default
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND (
        (table_name = 'User' AND column_name = 'authSource')
        OR (table_name = 'Account' AND column_name = 'entraTenantId')
        OR (table_name = 'Session' AND column_name = 'authIdentity')
      )
  `;
  const user = columns.find(
    (row) => row.table_name === "User" && row.column_name === "authSource",
  );
  const account = columns.find(
    (row) =>
      row.table_name === "Account" && row.column_name === "entraTenantId",
  );
  expect(user).toMatchObject({ is_nullable: "NO" });
  expect(user?.column_default).toMatch(/LOCAL/i);
  expect(account).toMatchObject({ is_nullable: "YES" });
  const session = columns.find(
    (row) => row.table_name === "Session" && row.column_name === "authIdentity",
  );
  expect(session).toMatchObject({ is_nullable: "YES" });

  const indexes = await db.$queryRaw<{ indexname: string }[]>`
    SELECT indexname FROM pg_indexes
    WHERE schemaname = 'public'
      AND indexname IN ('User_authSource_idx', 'Account_entraTenantId_idx')
  `;
  expect(indexes.map((row) => row.indexname).sort()).toEqual([
    "Account_entraTenantId_idx",
    "User_authSource_idx",
  ]);

  const enumValues = await db.$queryRaw<{ enumlabel: string }[]>`
    SELECT e.enumlabel
    FROM pg_enum e
    JOIN pg_type t ON t.oid = e.enumtypid
    WHERE t.typname = 'AuthSource'
    ORDER BY e.enumsortorder
  `;
  expect(enumValues.map((row) => row.enumlabel)).toEqual(["LOCAL", "ENTRA"]);

  const triggers = await db.$queryRaw<{ tgname: string }[]>`
    SELECT t.tgname
    FROM pg_trigger t
    JOIN pg_proc p ON p.oid = t.tgfoid
    WHERE t.tgname = 'Session_identity_binding_check'
      AND p.proname = 'enforce_session_identity_binding'
      AND NOT t.tgisinternal
  `;
  expect(triggers).toEqual([{ tgname: "Session_identity_binding_check" }]);
});

test("unique indexes and the Account cascade foreign key exist", async () => {
  const indexes = await db.$queryRaw<{ indexname: string }[]>`
    SELECT indexname
    FROM pg_indexes
    WHERE schemaname = 'public'
      AND tablename IN ('User', 'Session', 'Account', 'Verification')
  `;
  const indexNames = indexes.map((row) => row.indexname);

  expect(indexNames).toContain("User_authEmail_key");
  expect(indexNames).toContain("Session_token_key");
  expect(indexNames).toContain("Account_providerId_accountId_key");
  expect(indexNames).toContain("Account_userId_idx");
  expect(indexNames).toContain("Verification_identifier_idx");

  const foreignKeys = await db.$queryRaw<ForeignKeyRow[]>`
    SELECT conname, confdeltype::text AS confdeltype, confupdtype::text AS confupdtype
    FROM pg_constraint
    WHERE contype = 'f'
      AND confrelid = '"User"'::regclass
  `;

  expect(
    foreignKeys.find((row) => row.conname === "Account_userId_fkey"),
  ).toMatchObject({
    confdeltype: "c",
    confupdtype: "r",
  });
});

test("all 17 existing User foreign keys are preserved and Account is the only addition", async () => {
  const foreignKeys = await db.$queryRaw<{ conname: string }[]>`
    SELECT conname
    FROM pg_constraint
    WHERE contype = 'f'
      AND confrelid = '"User"'::regclass
  `;
  const names = foreignKeys.map((row) => row.conname).sort();
  const expected = [
    ...EXISTING_USER_FOREIGN_KEYS,
    "Account_userId_fkey",
  ].sort();

  expect(names).toEqual(expected);
  expect(names.filter((name) => name !== "Account_userId_fkey")).toEqual(
    [...EXISTING_USER_FOREIGN_KEYS].sort(),
  );
});

test("the seed creates one credential Account per user and unique session tokens", async () => {
  const rollback = new Error("Roll back the schema fixture.");
  const adminUsername = `schema-admin-${randomUUID()}`;
  const accessUsernames = [
    ...PROJECT_MANAGER_ACCOUNTS.map((account) => account.username),
    HO_ACCOUNT.username,
  ];

  await expect(
    db.$transaction(
      async (tx: Prisma.TransactionClient) => {
        await seedWith(tx, {
          adminUsername,
          adminPassword: `${randomUUID()}!Aa1`,
        });
        await seedAccess(tx, {
          temporaryPassword: `${randomUUID()}!Aa1`,
          preserveUsername: adminUsername,
        });

        const users = await tx.user.findMany({
          where: { username: { in: [adminUsername, ...accessUsernames] } },
          select: { id: true, username: true, passwordHash: true },
        });
        expect(users).toHaveLength(accessUsernames.length + 1);

        for (const user of users) {
          const accounts = await tx.account.findMany({
            where: {
              userId: user.id,
              providerId: "credential",
            },
          });
          expect(accounts).toHaveLength(1);
          expect(accounts[0]).toMatchObject({
            accountId: user.id,
            password: user.passwordHash,
          });
        }

        await tx.session.create({
          data: {
            userId: users[0].id,
            token: randomUUID(),
            expiresAt: new Date(Date.now() + 60_000),
          },
        });
        const sessions = await tx.session.findMany({
          select: { token: true },
        });
        expect(sessions.every((session) => Boolean(session.token))).toBe(true);
        expect(new Set(sessions.map((session) => session.token)).size).toBe(
          sessions.length,
        );

        throw rollback;
      },
      { timeout: 60_000 },
    ),
  ).rejects.toBe(rollback);
}, 90_000);
