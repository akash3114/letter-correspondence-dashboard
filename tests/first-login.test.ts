import { readFileSync } from "node:fs";
import { beforeEach, expect, test, vi } from "vitest";

const state = vi.hoisted(() => ({
  sessionId: "session-1" as string | null,
  mustChangePassword: false,
  redirects: [] as string[],
}));

vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    state.redirects.push(path);
    throw new Error("test redirect");
  },
}));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("@/lib/auth/session", () => ({
  readSessionId: async () => state.sessionId,
  setSessionCookie: async () => {},
  clearSessionCookie: async () => {},
}));
vi.mock("@/lib/db", () => ({
  db: {
    setting: { findMany: async () => [] },
    session: {
      findUnique: async () => ({
        id: "session-1",
        expiresAt: new Date(Date.now() + 60_000),
        lastSeenAt: new Date(),
        user: {
          id: "user-1",
          username: "alice",
          displayName: "Alice",
          email: null,
          isActive: true,
          mustChangePassword: state.mustChangePassword,
          role: {
            id: "role-1",
            key: "HO_USER",
            name: "HO User",
            permissions: [],
          },
          scopeGrants: [],
        },
      }),
      updateMany: async () => ({ count: 1 }),
    },
  },
}));

const { requireUser } = await import("@/lib/auth");

beforeEach(() => {
  state.sessionId = "session-1";
  state.mustChangePassword = false;
  state.redirects.length = 0;
});

test("ordinary authenticated users reach the workspace", async () => {
  const user = await requireUser();
  expect(user.username).toBe("alice");
  expect(state.redirects).toEqual([]);
});

test("mustChangePassword users are redirected to /change-password on workspace routes", async () => {
  state.mustChangePassword = true;
  await expect(requireUser()).rejects.toThrow("test redirect");
  expect(state.redirects).toEqual(["/change-password"]);
});

test("the change-password page still accepts mustChangePassword users", async () => {
  state.mustChangePassword = true;
  const user = await requireUser({ allowPasswordChange: true });
  expect(user.mustChangePassword).toBe(true);
  expect(state.redirects).toEqual([]);
});

test("anonymous visitors are redirected to /login", async () => {
  state.sessionId = null;
  await expect(requireUser()).rejects.toThrow("test redirect");
  expect(state.redirects).toEqual(["/login"]);
});

test("the blocking workspace layout opts out of instant validation", () => {
  const source = readFileSync(
    new URL("../app/(workspace)/layout.tsx", import.meta.url),
    "utf8",
  );
  expect(source).toContain("export const instant = false");
});

test("the change-password form provides a hidden browser-auth username field", () => {
  const source = readFileSync(
    new URL(
      "../app/(auth)/change-password/change-password-form.tsx",
      import.meta.url,
    ),
    "utf8",
  );
  expect(source).toMatch(/name="username"/);
  expect(source).toMatch(/autoComplete="username"/);
  expect(source).toMatch(/type="hidden"/);
});
