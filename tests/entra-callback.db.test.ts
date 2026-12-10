import { createSign, generateKeyPairSync, randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { db } from "./support/test-db";
import { resetEntraConfigForTests } from "@/lib/auth/entra-config";
import {
  entraIdentityBinding,
  SSO_SESSION_MAX_AGE_SECONDS,
} from "@/lib/auth/sso";

const TENANT = "11111111-1111-4111-8111-111111111111";
const CLIENT_ID = "22222222-2222-4222-8222-222222222222";
const AUTHORITY = "https://login.microsoftonline.com";
const ORIGIN = "http://localhost:3000";

const savedEnv: Record<string, string | undefined> = {};
for (const key of [
  "NODE_ENV",
  "BETTER_AUTH_URL",
  "APP_ORIGIN",
  "ENTRA_TENANT_ID",
  "ENTRA_CLIENT_ID",
  "ENTRA_CLIENT_SECRET",
]) {
  savedEnv[key] = process.env[key];
}
(process.env as Record<string, string | undefined>).NODE_ENV = "test";
process.env.BETTER_AUTH_URL = ORIGIN;
process.env.APP_ORIGIN = ORIGIN;
process.env.ENTRA_TENANT_ID = TENANT;
process.env.ENTRA_CLIENT_ID = CLIENT_ID;
process.env.ENTRA_CLIENT_SECRET = "callback-test-secret";
resetEntraConfigForTests();

const { createAuth } = await import("@/lib/auth/better-auth");

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
let currentIdToken = "";

function base64url(value: string | Buffer) {
  return Buffer.from(value).toString("base64url");
}

function signIdToken(claims: Record<string, unknown>) {
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(
    JSON.stringify({ alg: "RS256", typ: "JWT", kid: "callback-key" }),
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
        access_token: "access",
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

let roleId: string;
let userId: string;
const createdUserIds: string[] = [];

async function startFlow() {
  const publicAuth = createAuth({ disabledPaths: [] });
  const response = await publicAuth.handler(
    new Request(`${ORIGIN}/api/auth/sign-in/social`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN },
      body: JSON.stringify({
        provider: "microsoft",
        callbackURL: `${ORIGIN}/`,
        errorCallbackURL: `${ORIGIN}/login`,
        disableRedirect: true,
      }),
    }),
  );
  expect(response.status).toBe(200);
  const body = (await response.json()) as { url: string };
  const state = new URL(body.url).searchParams.get("state")!;
  const stateCookie = response.headers
    .getSetCookie()
    .find((cookie) => cookie.includes("state"))!;
  return { state, cookie: stateCookie.split(";")[0] };
}

async function createLinkedEntraUser() {
  const user = await db.user.create({
    data: {
      username: `callback-extra-${randomUUID()}`,
      displayName: "Callback Extra",
      email: null,
      authEmail: null,
      passwordHash: "unusable",
      authSource: "ENTRA",
      roleId,
      mustChangePassword: false,
    },
  });
  createdUserIds.push(user.id);
  const oid = randomUUID().toLowerCase();
  await db.account.create({
    data: {
      providerId: "microsoft",
      accountId: oid,
      entraTenantId: TENANT,
      userId: user.id,
    },
  });
  return { user, oid };
}

async function finishFlow(flow: { state: string; cookie: string }) {
  const publicAuth = createAuth();
  return publicAuth.handler(
    new Request(
      `${ORIGIN}/api/auth/callback/microsoft?code=fake&state=${flow.state}`,
      { headers: { cookie: flow.cookie } },
    ),
  );
}

beforeAll(async () => {
  vi.stubGlobal("fetch", fetchMock);
  const role = await db.role.upsert({
    where: { key: "HO_USER" },
    create: { key: "HO_USER", name: "HO User" },
    update: {},
  });
  roleId = role.id;
  const user = await db.user.create({
    data: {
      username: `callback-${randomUUID()}`,
      displayName: "Callback User",
      email: null,
      authEmail: null,
      passwordHash: "unusable",
      authSource: "ENTRA",
      roleId,
      mustChangePassword: false,
    },
  });
  userId = user.id;
  createdUserIds.push(user.id);
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await db.session.deleteMany({ where: { userId: { in: createdUserIds } } });
  await db.auditEvent.deleteMany({
    where: {
      OR: [
        { userId: { in: createdUserIds } },
        { entityId: { in: createdUserIds } },
        // Callback-stage denials have no resolved local user.
        { meta: { path: ["stage"], equals: "callback" } },
      ],
    },
  });
  await db.account.deleteMany({ where: { userId: { in: createdUserIds } } });
  await db.user.deleteMany({ where: { id: { in: createdUserIds } } });
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else (process.env as Record<string, string | undefined>)[key] = value;
  }
  resetEntraConfigForTests();
  await db.$disconnect();
});

test("the production provider completes a missing-email login and clamps the session to 48h", async () => {
  const oid = randomUUID().toLowerCase();
  await db.account.create({
    data: {
      providerId: "microsoft",
      accountId: oid,
      entraTenantId: TENANT,
      userId,
    },
  });
  const flow = await startFlow();
  currentIdToken = signIdToken({
    iss: `${AUTHORITY}/${TENANT}/v2.0`,
    aud: CLIENT_ID,
    tid: TENANT,
    oid,
    sub: oid,
    name: "Callback User",
  });

  const response = await finishFlow(flow);
  expect(response.status).toBe(302);
  expect(response.headers.get("location")).toBe(`${ORIGIN}/`);

  const session = await db.session.findFirstOrThrow({
    where: { userId },
    orderBy: { createdAt: "desc" },
  });
  expect(session.expiresAt.getTime()).toBeLessThanOrEqual(
    session.createdAt.getTime() + SSO_SESSION_MAX_AGE_SECONDS * 1000 + 2_000,
  );
  expect(session.authIdentity).toBe(entraIdentityBinding(oid, TENANT));
  const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
  expect(user.authEmail).toBeNull();
  expect(user.email).toBeNull();
  expect(
    await db.account.count({
      where: { userId, providerId: "microsoft" },
    }),
  ).toBe(1);
  expect(
    await db.auditEvent.count({
      where: { userId, action: "auth.sso.login.succeeded" },
    }),
  ).toBeGreaterThan(0);
});

test("an unknown oid with a matching local email creates no user or account", async () => {
  const localRole = await db.role.findUniqueOrThrow({
    where: { key: "HO_USER" },
  });
  const collisionEmail = `collision-${randomUUID()}@example.test`;
  const collision = await db.user.create({
    data: {
      username: `collision-${randomUUID()}`,
      displayName: "Collision",
      email: collisionEmail,
      authEmail: collisionEmail,
      passwordHash: "unusable",
      authSource: "LOCAL",
      roleId: localRole.id,
      mustChangePassword: false,
    },
  });
  createdUserIds.push(collision.id);

  const before = await Promise.all([db.user.count(), db.account.count()]);
  const flow = await startFlow();
  currentIdToken = signIdToken({
    iss: `${AUTHORITY}/${TENANT}/v2.0`,
    aud: CLIENT_ID,
    tid: TENANT,
    oid: randomUUID(),
    sub: randomUUID(),
    name: "Collision",
    email: collisionEmail,
  });
  const startedAt = new Date();
  const response = await finishFlow(flow);
  expect(response.status).toBe(302);
  expect(response.headers.get("location")).toContain("error=");
  expect(await Promise.all([db.user.count(), db.account.count()])).toEqual(
    before,
  );

  const denials = await db.auditEvent.findMany({
    where: {
      action: "auth.sso.login.denied",
      at: { gte: startedAt },
    },
  });
  expect(denials).toHaveLength(1);
  expect(denials[0].meta).toMatchObject({
    stage: "callback",
    reason: "account_not_linked",
  });
});

test("a linked account with a credential account is denied and no session is created", async () => {
  const { user, oid } = await createLinkedEntraUser();
  await db.account.create({
    data: {
      providerId: "credential",
      accountId: user.id,
      userId: user.id,
      password: "unusable",
    },
  });
  const before = await db.session.count({ where: { userId: user.id } });
  const flow = await startFlow();
  currentIdToken = signIdToken({
    iss: `${AUTHORITY}/${TENANT}/v2.0`,
    aud: CLIENT_ID,
    tid: TENANT,
    oid,
    sub: oid,
    name: "Callback Extra",
  });
  const startedAt = new Date();
  const response = await finishFlow(flow);
  expect(response.status).toBe(302);
  expect(response.headers.get("location")).toContain("error=");
  expect(await db.session.count({ where: { userId: user.id } })).toBe(before);
  const denials = await db.auditEvent.findMany({
    where: {
      action: "auth.sso.login.denied",
      entityId: user.id,
      at: { gte: startedAt },
    },
  });
  expect(denials).toHaveLength(1);
  expect((denials[0].meta as { reason?: string }).reason).toBe(
    "credential_account_present",
  );
});

test("a linked account with a wrong tenant is denied and no session is created", async () => {
  const { user, oid } = await createLinkedEntraUser();
  const before = await db.session.count({ where: { userId: user.id } });
  const flow = await startFlow();
  currentIdToken = signIdToken({
    iss: `${AUTHORITY}/${TENANT}/v2.0`,
    aud: CLIENT_ID,
    tid: "55555555-5555-4555-8555-555555555555",
    oid,
    sub: oid,
    name: "Callback Extra",
  });
  const startedAt = new Date();
  const response = await finishFlow(flow);
  expect(response.status).toBe(302);
  expect(response.headers.get("location")).toContain("error=");
  expect(await db.session.count({ where: { userId: user.id } })).toBe(before);
  const denials = await db.auditEvent.findMany({
    where: {
      action: "auth.sso.login.denied",
      entityId: user.id,
      at: { gte: startedAt },
    },
  });
  expect(denials).toHaveLength(1);
  expect((denials[0].meta as { reason?: string }).reason).toBe(
    "tenant_mismatch",
  );
});
