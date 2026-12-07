import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "./support/test-db";
import { hashPassword } from "@/lib/auth/password";
import { createAuth, getAuth, getInternalAuth } from "@/lib/auth/better-auth";

const suffix = randomUUID().replaceAll("-", "");
const username = `provider_test_${suffix}`;
const password = "correct horse battery staple";
const origin = "http://localhost:3000";
const baseUrl = `${origin}/api/auth`;

let userId: string;
let roleId: string;
let createdRoleId: string | null = null;

function post(
  auth: { handler: (request: Request) => Promise<Response> },
  path: string,
  body: unknown,
) {
  return auth.handler(
    new Request(`${baseUrl}${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin,
      },
      body: JSON.stringify(body),
    }),
  );
}

function getSessionCookie(response: Response) {
  const setCookies = response.headers.getSetCookie();
  expect(setCookies.length).toBeGreaterThan(0);
  return setCookies[0];
}

beforeAll(async () => {
  const existingRole = await db.role.findUnique({ where: { key: "HO_USER" } });
  const role =
    existingRole ??
    (await db.role.create({ data: { key: "HO_USER", name: "HO User" } }));
  if (!existingRole) createdRoleId = role.id;
  roleId = role.id;

  const passwordHash = await hashPassword(password);
  const user = await db.user.create({
    data: {
      username,
      displayName: "Provider Test",
      authEmail: null,
      passwordHash,
      roleId,
      mustChangePassword: false,
    },
  });
  userId = user.id;
  await db.account.create({
    data: {
      accountId: user.id,
      providerId: "credential",
      userId: user.id,
      password: passwordHash,
    },
  });
});

afterAll(async () => {
  await db.session.deleteMany({ where: { userId } });
  await db.account.deleteMany({ where: { userId } });
  await db.user.deleteMany({ where: { id: userId } });
  if (createdRoleId) await db.role.delete({ where: { id: createdRoleId } });
  await db.$disconnect();
});

describe("Better Auth provider endpoints", () => {
  it("signs in a username-only user and reads the session back", async () => {
    const auth = createAuth({ disabledPaths: [] });

    const response = await post(auth, "/sign-in/username", {
      username,
      password,
    });
    expect(response.status).toBe(200);

    const setCookie = getSessionCookie(response);
    expect(setCookie).toMatch(/^letters_session=/);
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toMatch(/SameSite=Lax/i);
    expect(setCookie).toContain("Path=/");
    expect(setCookie).toContain("Max-Age=604800");

    const cookie = setCookie.split(";")[0];
    const sessionResponse = await auth.handler(
      new Request(`${baseUrl}/get-session`, {
        headers: { cookie, origin },
      }),
    );
    expect(sessionResponse.status).toBe(200);
    const session = (await sessionResponse.json()) as {
      user?: { id?: string; email?: string | null };
    };
    expect(session.user?.id).toBe(userId);
    expect(session.user?.email).toBeNull();
  });

  it("rejects a wrong password with 401", async () => {
    const auth = createAuth({ disabledPaths: [] });

    const response = await post(auth, "/sign-in/username", {
      username,
      password: "definitely-wrong",
    });
    expect(response.status).toBe(401);
  });

  it("keeps every public mutation disabled and get-session read-only", async () => {
    const auth = getAuth();
    const signUpEmail = `disabled-signup-${suffix}@example.test`;

    const signUp = await post(auth, "/sign-up/email", {
      name: "Disabled Signup",
      email: signUpEmail,
      password,
    });
    expect(signUp.status).toBe(404);
    expect(await db.user.count({ where: { authEmail: signUpEmail } })).toBe(0);

    const signIn = await post(auth, "/sign-in/username", {
      username,
      password,
    });
    expect(signIn.status).toBe(404);

    const anonymous = await auth.handler(new Request(`${baseUrl}/get-session`));
    expect(anonymous.status).toBe(200);
    const anonymousSession = await anonymous.json();
    expect(anonymousSession?.user ?? null).toBeNull();
  });

  it("exposes a server-only sign-in seam through the internal auth instance", async () => {
    const result = await getInternalAuth().api.signInUsername({
      body: { username, password },
      headers: new Headers(),
    });

    expect(result.token).toBeTruthy();
    expect(result.user.id).toBe(userId);
  });

  it("uses the __Secure-letters_session cookie in production", async () => {
    const env = process.env as Record<string, string | undefined>;
    const previousNodeEnv = env.NODE_ENV;
    try {
      env.NODE_ENV = "production";
      const auth = createAuth({ disabledPaths: [] });
      const response = await post(auth, "/sign-in/username", {
        username,
        password,
      });
      expect(response.status).toBe(200);

      const setCookie = getSessionCookie(response);
      expect(setCookie).toMatch(/^__Secure-letters_session=/);
      expect(setCookie).toMatch(/;\s*Secure/i);
    } finally {
      env.NODE_ENV = previousNodeEnv;
    }
  });
});
