import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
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
vi.mock("next/navigation", () => ({
  redirect: () => {
    throw new Error("test redirect");
  },
}));

const { saveMaster } = await import("@/app/(workspace)/admin/masters/actions");
const suffix = randomUUID();
const code = `TEST-${suffix}`;
let userId: string;
let roleId: string | null = null;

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
      username: `master-test-${suffix}`,
      displayName: "Test",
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
  await db.entity.deleteMany({ where: { code } });
  await db.user.delete({ where: { id: userId } });
  if (roleId) await db.role.delete({ where: { id: roleId } });
  await db.$disconnect();
});

test("master creation and editing persist audit history", async () => {
  const form = new FormData();
  form.set("kind", "entities");
  form.set("name", "Test entity");
  form.set("code", code);
  form.set("isActive", "on");
  await expect(saveMaster({}, form)).rejects.toThrow("test redirect");
  const created = await db.entity.findUniqueOrThrow({ where: { code } });
  const creation = await db.auditEvent.findFirstOrThrow({
    where: { entityId: created.id, action: "master.created" },
  });
  expect(creation.after).toMatchObject({ name: "Test entity", isActive: true });

  form.set("id", created.id);
  form.set("name", "Updated entity");
  form.delete("isActive");
  await expect(saveMaster({}, form)).rejects.toThrow("test redirect");
  expect(
    await db.entity.findUniqueOrThrow({ where: { id: created.id } }),
  ).toMatchObject({ name: "Updated entity", isActive: false });
  const update = await db.auditEvent.findFirstOrThrow({
    where: { entityId: created.id, action: "master.updated" },
  });
  expect(update.before).toMatchObject({ name: "Test entity", isActive: true });
  expect(update.after).toMatchObject({
    name: "Updated entity",
    isActive: false,
  });
});
