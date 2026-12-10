import { readFileSync } from "node:fs";
import { beforeEach, expect, test, vi } from "vitest";
import { hashPassword } from "@/lib/auth/password";

const CURRENT_PASSWORD = "correct horse battery";
const NEW_PASSWORD = "another valid password";

const state = vi.hoisted(() => ({
  providerSession: {
    sessionId: "session-1",
    userId: "user-1",
    token: "provider-token",
  } as { sessionId: string; userId: string; token: string } | null,
  mustChangePassword: false,
  roleKey: "HO_USER" as string,
  passwordHash: "",
  signInCalls: 0,
  redirects: [] as string[],
  redirectTypes: [] as string[],
  revalidations: [] as { path: string; type?: string }[],
  events: [] as string[],
}));

vi.mock("next/navigation", () => ({
  RedirectType: { push: "push", replace: "replace" },
  redirect: (path: string, type?: string) => {
    state.redirects.push(path);
    state.redirectTypes.push(type ?? "push");
    state.events.push(`redirect:${path}:${type ?? "push"}`);
    throw new Error("test redirect");
  },
}));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/cache", () => ({
  revalidatePath: (path: string, type?: string) => {
    state.revalidations.push({ path, type });
    state.events.push(`revalidate:${path}:${type ?? "page"}`);
  },
}));
vi.mock("@/lib/auth/session", () => ({
  clearSessionCookie: async () => {},
}));
vi.mock("@/lib/auth/provider", () => ({
  getProviderSession: async () => state.providerSession,
  signInWithUsername: async () => {
    state.signInCalls += 1;
    state.providerSession ??= {
      sessionId: "session-1",
      userId: "user-1",
      token: "provider-token",
    };
    return state.providerSession;
  },
  revokeProviderSession: async () => {
    state.providerSession = null;
  },
}));
vi.mock("@/lib/db", () => {
  const user = () => ({
    id: "user-1",
    username: "alice",
    displayName: "Alice",
    email: null,
    authSource: "LOCAL",
    isActive: true,
    mustChangePassword: state.mustChangePassword,
    departmentId: null,
    customRoleId: null,
    department: null,
    role: {
      id: "role-1",
      key: state.roleKey,
      name: "HO User",
      permissions: [],
    },
    customRole: null,
    scopeGrants: [],
  });
  const transactionClient = {
    $queryRaw: async () => [
      {
        id: "user-1",
        passwordHash: state.passwordHash,
        isActive: true,
        authSource: "LOCAL",
        failedLoginCount: 0,
        lockedUntil: null,
      },
    ],
    session: {
      findFirst: async () => ({ id: state.providerSession?.sessionId }),
      create: async () => ({ id: "session-1" }),
      deleteMany: async () => ({ count: 0 }),
    },
    user: {
      update: async (args: { data: Record<string, unknown> }) => {
        if (typeof args.data.mustChangePassword === "boolean") {
          state.mustChangePassword = args.data.mustChangePassword;
        }
        return {};
      },
    },
    account: {
      updateMany: async () => ({ count: 1 }),
      upsert: async () => ({}),
    },
    auditEvent: { create: async () => ({}) },
  };
  return {
    db: {
      setting: { findMany: async () => [] },
      session: {
        findUnique: async () =>
          state.providerSession
            ? {
                id: state.providerSession.sessionId,
                userId: state.providerSession.userId,
                authIdentity: null,
                createdAt: new Date(),
                expiresAt: new Date(Date.now() + 60_000),
                lastSeenAt: new Date(),
                user: { authSource: "LOCAL" },
              }
            : null,
        updateMany: async () => ({
          count: state.providerSession ? 1 : 0,
        }),
        deleteMany: async () => ({ count: 0 }),
        delete: async () => ({}),
      },
      user: { findUnique: async () => user() },
      account: { updateMany: async () => ({ count: 1 }) },
      $transaction: async (callback: (tx: unknown) => Promise<unknown>) =>
        callback(transactionClient),
    },
  };
});

const { requireUser } = await import("@/lib/auth");
const { changePasswordAction, loginAction } =
  await import("@/lib/auth/actions");

function authForm(overrides: Record<string, string> = {}) {
  const formData = new FormData();
  formData.set("username", "alice");
  formData.set("password", CURRENT_PASSWORD);
  formData.set("currentPassword", CURRENT_PASSWORD);
  formData.set("newPassword", NEW_PASSWORD);
  formData.set("confirmPassword", NEW_PASSWORD);
  for (const [key, value] of Object.entries(overrides)) {
    formData.set(key, value);
  }
  return formData;
}

beforeEach(async () => {
  state.providerSession = {
    sessionId: "session-1",
    userId: "user-1",
    token: "provider-token",
  };
  state.mustChangePassword = false;
  state.roleKey = "HO_USER";
  state.signInCalls = 0;
  state.redirects.length = 0;
  state.redirectTypes.length = 0;
  state.revalidations.length = 0;
  state.events.length = 0;
  state.passwordHash = await hashPassword(CURRENT_PASSWORD);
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
  state.providerSession = null;
  await expect(requireUser()).rejects.toThrow("test redirect");
  expect(state.redirects).toEqual(["/login"]);
});

test("successful password change clears mustChangePassword and returns the server-owned /dashboard destination without a Next redirect", async () => {
  state.mustChangePassword = true;

  const result = await changePasswordAction({}, authForm());

  expect(result).toEqual({ success: true, destination: "/dashboard" });
  expect(state.mustChangePassword).toBe(false);
  expect(state.redirects).toEqual([]);
  expect(state.redirectTypes).toEqual([]);
  expect(state.revalidations).toEqual([{ path: "/", type: "layout" }]);
  expect(state.events).toEqual(["revalidate:/:layout"]);
});

test("the next authenticated request after a password change reaches the workspace", async () => {
  state.mustChangePassword = true;
  await changePasswordAction({}, authForm());

  const user = await requireUser();
  expect(user.mustChangePassword).toBe(false);
  expect(state.revalidations).toEqual([{ path: "/", type: "layout" }]);
  expect(state.redirects).toEqual([]);
});

test("user-supplied redirect fields cannot influence the returned destination", async () => {
  state.mustChangePassword = true;
  const form = authForm({
    destination: "https://evil.example/steal",
    redirect: "https://evil.example/steal",
    next: "//evil.example/steal",
    url: "https://evil.example/steal",
    returnTo: "https://evil.example/steal",
  });

  const result = await changePasswordAction({}, form);

  expect(result).toEqual({ success: true, destination: "/dashboard" });
  expect(state.redirects).toEqual([]);
  expect(state.events).toEqual(["revalidate:/:layout"]);
});

test("a rejected password change returns an error only and keeps the user on the form", async () => {
  const result = await changePasswordAction(
    {},
    authForm({ currentPassword: "not the current password" }),
  );

  expect(result.error).toEqual(expect.any(String));
  expect(result.success).toBeUndefined();
  expect(result.destination).toBeUndefined();
  expect(state.revalidations).toEqual([]);
  expect(state.redirects).toEqual([]);
  expect(state.events).toEqual([]);
});

test("a password policy failure returns no destination, redirect, or invalidation", async () => {
  const result = await changePasswordAction(
    {},
    authForm({ newPassword: "short", confirmPassword: "short" }),
  );

  expect(result).toEqual({ error: "Password must be at least 12 characters." });
  expect(result.success).toBeUndefined();
  expect(result.destination).toBeUndefined();
  expect(state.revalidations).toEqual([]);
  expect(state.redirects).toEqual([]);
  expect(state.events).toEqual([]);
});

test("a mismatched confirmation does not touch the session or navigate", async () => {
  const result = await changePasswordAction(
    {},
    authForm({ confirmPassword: "a different valid password" }),
  );

  expect(result).toEqual({ error: "The new passwords do not match." });
  expect(result.success).toBeUndefined();
  expect(result.destination).toBeUndefined();
  expect(state.revalidations).toEqual([]);
  expect(state.redirects).toEqual([]);
  expect(state.events).toEqual([]);
  expect(state.mustChangePassword).toBe(false);
});

test("successful sign-in redirects to /dashboard and leaves cache invalidation to the session cookie", async () => {
  await expect(loginAction({}, authForm())).rejects.toThrow("test redirect");
  expect(state.events).toEqual(["redirect:/dashboard:push"]);
  expect(state.revalidations).toEqual([]);
});

test("successful sign-in lands a project manager on the claims register", async () => {
  state.roleKey = "PROJECT_MANAGER";
  await expect(loginAction({}, authForm())).rejects.toThrow("test redirect");
  expect(state.events).toEqual(["redirect:/register:push"]);
});

test("successful sign-in ignores every user-supplied redirect target", async () => {
  const form = authForm({
    destination: "https://evil.example/steal",
    redirect: "https://evil.example/steal",
    next: "//evil.example/steal",
    url: "https://evil.example/steal",
    returnTo: "https://evil.example/steal",
  });
  await expect(loginAction({}, form)).rejects.toThrow("test redirect");
  expect(state.redirects).toEqual(["/dashboard"]);
  expect(state.events.some((event) => event.includes("evil.example"))).toBe(
    false,
  );
});

test("a password change returns the register destination for a project manager", async () => {
  state.mustChangePassword = true;
  state.roleKey = "PROJECT_MANAGER";

  const result = await changePasswordAction({}, authForm());

  expect(result).toEqual({ success: true, destination: "/register" });
  expect(state.redirects).toEqual([]);
  expect(state.revalidations).toEqual([{ path: "/", type: "layout" }]);
});

test("the blocking workspace route opts out of instant validation", () => {
  const layoutSource = readFileSync(
    new URL("../app/(workspace)/layout.tsx", import.meta.url),
    "utf8",
  );
  const dashboardSource = readFileSync(
    new URL("../app/(workspace)/dashboard/page.tsx", import.meta.url),
    "utf8",
  );
  expect(layoutSource).toContain("export const instant = false");
  expect(dashboardSource).toContain("export const instant = false");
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

test("the client form uses window.location.replace with the fixed server result, not router navigation", () => {
  const source = readFileSync(
    new URL(
      "../app/(auth)/change-password/change-password-form.tsx",
      import.meta.url,
    ),
    "utf8",
  );
  expect(source).toContain("window.location.replace");
  expect(source).toContain("state.success");
  expect(source).toContain("state.destination");
  expect(source).not.toMatch(/router\.(replace|push|refresh|back)/);
  expect(source).not.toContain("useRouter");
  // Same-origin guard: no external, protocol-relative or backslash-normalized target.
  expect(source).toContain("new URL(destination, window.location.origin)");
  expect(source).toContain("target.origin !== window.location.origin");
});

test("the action owns a fixed internal destination and never reads a redirect target from input", () => {
  const source = readFileSync(
    new URL("../lib/auth/actions.ts", import.meta.url),
    "utf8",
  );
  const loginActionSource = source.slice(
    source.indexOf("export async function loginAction"),
    source.indexOf("export async function logoutAction"),
  );
  // The destination is derived from the result user through the pure helper —
  // never from form data, query parameters or any other request input.
  expect(source).toContain("destination: landingPathFor(user)");
  expect(loginActionSource).toContain("redirect(landingPathFor(result.user))");
  // Login must not re-read the session cookie it has not committed yet.
  expect(loginActionSource).not.toContain("getCurrentUser");
  expect(source).not.toMatch(
    /formData\.get\(["'](?:destination|redirect|returnTo|next|url|href)["']\)/i,
  );
  expect(source).not.toContain("searchParams");
  expect(source).not.toMatch(/redirect\([^)]*destination/i);
  // The success branch must not call Next's redirect() at all.
  expect(source).not.toContain("RedirectType");
});

test("the landing helper is pure and role-only", () => {
  const source = readFileSync(
    new URL("../lib/authz.ts", import.meta.url),
    "utf8",
  );
  expect(source).toContain("export function landingPathFor(");
  expect(source).toContain(
    'return canViewDashboard(user) ? "/dashboard" : "/register";',
  );
  expect(source).toContain("export const DASHBOARD_ROLES = [");
  expect(source).toContain('"SUPER_ADMIN",');
  expect(source).toContain('"HO_USER",');
  // No PROJECT_MANAGER in the dashboard role set.
  const roleSet = source.slice(
    source.indexOf("export const DASHBOARD_ROLES"),
    source.indexOf("export function canViewDashboard"),
  );
  expect(roleSet).not.toContain("PROJECT_MANAGER");
});
