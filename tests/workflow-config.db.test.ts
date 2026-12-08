import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "./support/test-db";

const actor = vi.hoisted(() => ({
  user: null as null | {
    id: string;
    role: { key: "SUPER_ADMIN"; permissions: never[] };
    scopeGrants: never[];
  },
}));
vi.mock("@/lib/auth", () => ({ requireUser: async () => actor.user }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const { saveStatus } = await import("@/app/(workspace)/admin/workflow/actions");

const suffix = randomUUID();
const statusName = `Phase3 Status ${suffix}`;
let userId: string;
let roleId: string | null = null;
let statusId: string;
const rollback = Symbol("rollback");

async function withRolledBackVersion(
  work: (tx: Prisma.TransactionClient, id: string) => Promise<void>,
): Promise<void> {
  try {
    await db.$transaction(async (tx) => {
      const version = await tx.workflowConfigVersion.create({
        data: {
          version: 90_000 + Math.floor(Math.random() * 1_000),
          status: "PUBLISHED",
          snapshot: { statusId },
          createdBy: userId,
          publishedBy: userId,
          publishedAt: new Date(),
        },
      });
      await work(tx, version.id);
      throw rollback;
    });
  } catch (error) {
    if (error !== rollback) throw error;
  }
}

beforeAll(async () => {
  const existing = await db.role.findUnique({ where: { key: "SUPER_ADMIN" } });
  const role =
    existing ??
    (await db.role.create({
      data: { key: "SUPER_ADMIN", name: "Super Admin" },
    }));
  if (!existing) roleId = role.id;
  const user = await db.user.create({
    data: {
      username: `workflow-config-${suffix}`,
      displayName: "Workflow config test",
      passwordHash: "test",
      roleId: role.id,
      mustChangePassword: false,
    },
  });
  userId = user.id;
  actor.user = {
    id: user.id,
    role: { key: "SUPER_ADMIN", permissions: [] },
    scopeGrants: [],
  };
});

afterAll(async () => {
  await db.auditEvent.deleteMany({ where: { userId } });
  if (statusId) await db.status.deleteMany({ where: { id: statusId } });
  await db.user.delete({ where: { id: userId } });
  if (roleId) await db.role.delete({ where: { id: roleId } });
  await db.$disconnect();
});

test("status edits are audited and published versions cannot be rewritten", async () => {
  const form = new FormData();
  form.set("name", statusName);
  form.set("category", "OPEN");
  form.set("sortOrder", "900");
  form.set("isActive", "on");
  expect(await saveStatus({}, form)).toEqual({ message: "Status saved." });

  const status = await db.status.findUniqueOrThrow({
    where: { name: statusName },
  });
  statusId = status.id;
  const audit = await db.auditEvent.findFirstOrThrow({
    where: {
      entityType: "Status",
      entityId: status.id,
      action: "config.status_saved",
    },
  });
  expect(audit.after).toMatchObject({ name: statusName, category: "OPEN" });

  await withRolledBackVersion(async (tx, id) => {
    await expect(
      tx.workflowConfigVersion.update({
        where: { id },
        data: { snapshot: { statusId: "changed" } },
      }),
    ).rejects.toThrow(/immutable/i);
  });
  await withRolledBackVersion(async (tx, id) => {
    await expect(
      tx.workflowConfigVersion.delete({ where: { id } }),
    ).rejects.toThrow(/immutable/i);
  });
});
