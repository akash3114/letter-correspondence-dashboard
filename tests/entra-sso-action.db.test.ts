import { createSign, generateKeyPairSync, randomUUID } from "node:crypto";
import { afterAll, expect, test, vi } from "vitest";
import { resetEntraConfigForTests } from "@/lib/auth/entra-config";
import { db } from "./support/test-db";

const ORIGIN = "http://localhost:3000";
const TENANT = "11111111-1111-4111-8111-111111111111";
const CLIENT_ID = "22222222-2222-4222-8222-222222222222";

const cookieStore = vi.hoisted(() => ({
  set: vi.fn(),
  delete: vi.fn(),
}));

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ origin: "http://localhost:3000" }),
  cookies: async () => cookieStore,
}));
vi.mock("next/headers.js", () => ({
  headers: async () => new Headers({ origin: "http://localhost:3000" }),
  cookies: async () => cookieStore,
}));

const saved: Record<string, string | undefined> = {};
for (const key of [
  "NODE_ENV",
  "BETTER_AUTH_URL",
  "APP_ORIGIN",
  "ENTRA_TENANT_ID",
  "ENTRA_CLIENT_ID",
  "ENTRA_CLIENT_SECRET",
]) {
  saved[key] = process.env[key];
}
(process.env as Record<string, string | undefined>).NODE_ENV = "test";
process.env.BETTER_AUTH_URL = ORIGIN;
process.env.APP_ORIGIN = ORIGIN;
process.env.ENTRA_TENANT_ID = TENANT;
process.env.ENTRA_CLIENT_ID = CLIENT_ID;
process.env.ENTRA_CLIENT_SECRET = "action-test-secret";
resetEntraConfigForTests();

const { startSsoAction } = await import("@/lib/auth/sso-actions");
const { createAuth } = await import("@/lib/auth/better-auth");

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
let currentIdToken = "";

function base64url(value: string | Buffer) {
  return Buffer.from(value).toString("base64url");
}

/**
 * Next.js serializes every cookie written through `cookies().set()` with
 * `encodeURIComponent` (see @edge-runtime/cookies `stringifyCookie`). The
 * browser stores that exact value and sends it back in the callback request,
 * so tests must apply the same encoding instead of replaying the argument
 * given to `cookies().set()` verbatim.
 */
function browserCookiePair(name: string, value: string) {
  return `${name}=${encodeURIComponent(value)}`;
}

function signIdToken(claims: Record<string, unknown>) {
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(
    JSON.stringify({ alg: "RS256", typ: "JWT", kid: "action-key" }),
  );
  const payload = base64url(
    JSON.stringify({ iat: now, nbf: now, exp: now + 600, ...claims }),
  );
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${payload}`);
  signer.end();
  return `${header}.${payload}.${base64url(signer.sign(privateKey))}`;
}

const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
  const url = typeof input === "string" ? input : input.toString();
  if (url.endsWith("/oauth2/v2.0/token")) {
    return new Response(
      JSON.stringify({
        access_token: "action-access",
        token_type: "Bearer",
        expires_in: 3600,
        scope: "openid profile email",
        id_token: currentIdToken,
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }
  throw new Error(`Unexpected network request: ${url}`);
});

afterAll(async () => {
  vi.unstubAllGlobals();
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else (process.env as Record<string, string | undefined>)[key] = value;
  }
  resetEntraConfigForTests();
  await db.$disconnect();
});

test("the server action returns the Microsoft URL and persists the state cookie", async () => {
  const result = await startSsoAction({}, new FormData());

  expect(result.url).toContain(
    `https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/authorize`,
  );
  expect(result.url).toContain("code_challenge_method=S256");
  expect(result.url).toContain("scope=openid+profile+email");
  expect(cookieStore.set).toHaveBeenCalled();
  const [name, value, options] = cookieStore.set.mock.calls[0] as [
    string,
    string,
    Record<string, unknown>,
  ];
  expect(name).toBe("letters.state");
  expect(value.length).toBeGreaterThan(20);
  // The local origin is HTTP, so the signed state cookie is not Secure. It
  // must still be host-wide, HttpOnly, SameSite=Lax and short lived.
  expect(options).toMatchObject({
    path: "/",
    maxAge: 300,
    httpOnly: true,
    sameSite: "lax",
  });
  expect(options.secure).not.toBe(true);
  expect(options.domain).toBeUndefined();
  const state = new URL(result.url!).searchParams.get("state");
  expect(state).toBeTruthy();
  expect(decodeURIComponent(value).startsWith(`${state}.`)).toBe(true);
  const verification = await db.verification.findFirst({
    where: { identifier: { contains: state! } },
  });
  expect(verification).toBeTruthy();
  if (verification) {
    await db.verification.delete({ where: { id: verification.id } });
  }
  expect(randomUUID()).toBeTruthy();
});

test("a wrong or missing state cookie is rejected and audited as a callback denial", async () => {
  const startedAt = new Date();
  cookieStore.set.mockClear();
  const result = await startSsoAction({}, new FormData());
  const state = new URL(result.url!).searchParams.get("state")!;
  const stateCookie = cookieStore.set.mock.calls
    .map(([name, value]) => ({
      name: name as string,
      value: value as string,
    }))
    .find((cookie) => cookie.name === "letters.state");
  expect(stateCookie).toBeTruthy();

  const publicAuth = createAuth();
  try {
    const wrong = await publicAuth.handler(
      new Request(
        `${ORIGIN}/api/auth/callback/microsoft?code=fake&state=${state}`,
        {
          headers: {
            cookie: `${stateCookie!.name}=${encodeURIComponent("forged.signature")}`,
          },
        },
      ),
    );
    expect(wrong.status).toBe(302);
    expect(wrong.headers.get("location")).toBe(
      `${ORIGIN}/login?error=state_mismatch`,
    );

    const missing = await publicAuth.handler(
      new Request(
        `${ORIGIN}/api/auth/callback/microsoft?code=fake&state=${state}`,
      ),
    );
    expect(missing.status).toBe(302);
    expect(missing.headers.get("location")).toBe(
      `${ORIGIN}/login?error=state_mismatch`,
    );

    const denials = await db.auditEvent.findMany({
      where: {
        action: "auth.sso.login.denied",
        at: { gte: startedAt },
        meta: { path: ["stage"], equals: "callback" },
      },
    });
    expect(denials).toHaveLength(2);
    for (const denial of denials) {
      expect(denial.meta).toMatchObject({
        reason: "state_mismatch",
        stage: "callback",
      });
    }
  } finally {
    await db.verification.deleteMany({
      where: { identifier: { contains: state } },
    });
    await db.auditEvent.deleteMany({
      where: { action: "auth.sso.login.denied", at: { gte: startedAt } },
    });
  }
});

test("the forwarded state cookie is accepted by the public callback", async () => {
  const role = await db.role.upsert({
    where: { key: "HO_USER" },
    create: { key: "HO_USER", name: "HO User" },
    update: {},
  });
  const user = await db.user.create({
    data: {
      username: `action-callback-${randomUUID()}`,
      displayName: "Action Callback",
      email: null,
      authEmail: null,
      passwordHash: "unusable",
      authSource: "ENTRA",
      roleId: role.id,
      mustChangePassword: false,
    },
  });
  const oid = randomUUID().toLowerCase();
  await db.account.create({
    data: {
      providerId: "microsoft",
      accountId: oid,
      entraTenantId: TENANT,
      userId: user.id,
    },
  });
  cookieStore.set.mockClear();
  vi.stubGlobal("fetch", fetchMock);

  try {
    const result = await startSsoAction({}, new FormData());
    const state = new URL(result.url!).searchParams.get("state")!;
    const stateCookie = cookieStore.set.mock.calls
      .map(([name, value]) => ({
        name: name as string,
        value: value as string,
      }))
      .find((cookie) => cookie.name.includes("state"));
    expect(stateCookie).toBeTruthy();

    currentIdToken = signIdToken({
      iss: `https://login.microsoftonline.com/${TENANT}/v2.0`,
      aud: CLIENT_ID,
      tid: TENANT,
      oid,
      sub: oid,
      name: "Action Callback",
    });
    const response = await createAuth().handler(
      new Request(
        `${ORIGIN}/api/auth/callback/microsoft?code=fake&state=${state}`,
        {
          headers: {
            cookie: browserCookiePair(stateCookie!.name, stateCookie!.value),
          },
        },
      ),
    );
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(`${ORIGIN}/`);
    expect(await db.session.count({ where: { userId: user.id } })).toBe(1);
  } finally {
    await db.session.deleteMany({ where: { userId: user.id } });
    await db.auditEvent.deleteMany({
      where: { OR: [{ userId: user.id }, { entityId: user.id }] },
    });
    await db.account.deleteMany({ where: { userId: user.id } });
    await db.user.delete({ where: { id: user.id } });
  }
});
