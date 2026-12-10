import { describe, expect, it } from "vitest";
import { createTestCertificate } from "./support/entra-test-cert";

// lib/db builds a Prisma client at module scope. The unit project has no
// database, but constructing the client does not connect, so a placeholder URL
// is enough for createAuth() options inspection.
process.env.DATABASE_URL ||=
  "postgresql://letters_test:letters_test_local@127.0.0.1:55432/letters_test?schema=public";

const { createAuth } = await import("@/lib/auth/better-auth");
const { SESSION_COOKIE_BASE_NAME } = await import("@/lib/auth/constants");
const { resetEntraConfigForTests } = await import("@/lib/auth/entra-config");
const { hashPassword, verifyPassword } = await import("@/lib/auth/password");

const ENTRA_TENANT = "11111111-1111-4111-8111-111111111111";
const ENTRA_CLIENT = "22222222-2222-4222-8222-222222222222";
const ENTRA_ENV = [
  "ENTRA_TENANT_ID",
  "ENTRA_CLIENT_ID",
  "ENTRA_CLIENT_SECRET",
  "ENTRA_CLIENT_CERTIFICATE",
  "ENTRA_PRIVATE_KEY",
  "APP_ORIGIN",
  "BETTER_AUTH_URL",
] as const;

function withEntraEnv<T>(env: Record<string, string>, run: () => T): T {
  const saved = new Map<string, string | undefined>();
  for (const key of ENTRA_ENV) saved.set(key, process.env[key]);
  try {
    for (const [key, value] of Object.entries(env)) process.env[key] = value;
    resetEntraConfigForTests();
    return run();
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    resetEntraConfigForTests();
  }
}

const PUBLIC_DISABLED_PATHS = [
  "/sign-up/email",
  "/sign-in/email",
  "/sign-in/username",
  "/sign-out",
  "/update-user",
  "/change-password",
  "/change-email",
  "/request-password-reset",
  "/reset-password",
  "/is-username-available",
  "/list-sessions",
  "/revoke-session",
  "/revoke-sessions",
  "/revoke-other-sessions",
  "/update-session",
];

describe("Better Auth provider configuration", () => {
  it("maps provider models and fields onto the existing application tables", () => {
    const auth = createAuth();

    expect(auth.options.user?.modelName).toBe("User");
    expect(auth.options.user?.fields?.name).toBe("displayName");
    expect(auth.options.user?.fields?.email).toBe("authEmail");
    expect(auth.options.session?.modelName).toBe("Session");
    expect(auth.options.session?.fields?.ipAddress).toBe("ip");
    expect(auth.options.account?.modelName).toBe("Account");
    expect(auth.options.verification?.modelName).toBe("Verification");
  });

  it("enables credential sign-in without public sign-up or email verification", () => {
    const auth = createAuth();
    const emailAndPassword = auth.options.emailAndPassword;

    expect(emailAndPassword?.enabled).toBe(true);
    expect(emailAndPassword?.disableSignUp).toBe(true);
    expect(emailAndPassword?.requireEmailVerification).toBe(false);
    expect(emailAndPassword?.password?.hash).toBe(hashPassword);
    expect(typeof emailAndPassword?.password?.verify).toBe("function");
  });

  it("preserves Argon2id hashes through the password verify helper", async () => {
    const auth = createAuth();
    const hash = await hashPassword("provider-config-password");
    const verify = auth.options.emailAndPassword?.password?.verify;

    expect(verify).toBeDefined();
    await expect(
      verify?.({ hash, password: "provider-config-password" }),
    ).resolves.toBe(true);
    await expect(verify?.({ hash, password: "wrong-password" })).resolves.toBe(
      false,
    );
    await expect(
      verifyPassword(hash, "provider-config-password"),
    ).resolves.toBe(true);
  });

  it("uses the application session cookie name and server-owned expiry", () => {
    const auth = createAuth();

    expect(auth.options.advanced?.cookies?.session_token?.name).toBe(
      SESSION_COOKIE_BASE_NAME,
    );
    expect(auth.options.advanced?.useSecureCookies).toBe(false);
    expect(auth.options.session?.expiresIn).toBe(604800);
    expect(auth.options.session?.disableSessionRefresh).toBe(true);
    expect(auth.options.session?.additionalFields?.authIdentity).toMatchObject({
      type: "string",
      required: false,
      input: false,
    });
  });

  it("forces secure cookies in production only", () => {
    const env = process.env as Record<string, string | undefined>;
    const previousNodeEnv = env.NODE_ENV;
    try {
      env.NODE_ENV = "production";
      const auth = createAuth();
      expect(auth.options.advanced?.useSecureCookies).toBe(true);
    } finally {
      env.NODE_ENV = previousNodeEnv;
    }
  });

  it("disables every public mutation path while keeping get-session readable", () => {
    const auth = createAuth();
    const disabledPaths = auth.options.disabledPaths ?? [];

    for (const path of PUBLIC_DISABLED_PATHS) {
      expect(disabledPaths).toContain(path);
    }
    expect(disabledPaths).not.toContain("/get-session");
  });

  it("is trusted only on the configured application origin", () => {
    const auth = createAuth();
    expect(auth.options.trustedOrigins).toEqual(["http://localhost:3000"]);
  });

  it("registers the username plugin without displayUsername and nextCookies last", () => {
    const auth = createAuth();
    const plugins = auth.options.plugins ?? [];
    const usernamePlugin = plugins.find((plugin) => plugin.id === "username");

    expect(usernamePlugin?.options?.displayUsername).toBe(false);
    expect(plugins.at(-1)?.id).toBe("next-cookies");
  });

  it("configures the Microsoft provider with the exact approved flags", () => {
    withEntraEnv(
      {
        BETTER_AUTH_URL: "http://localhost:3000",
        APP_ORIGIN: "http://localhost:3000",
        ENTRA_TENANT_ID: ENTRA_TENANT,
        ENTRA_CLIENT_ID: ENTRA_CLIENT,
        ENTRA_CLIENT_SECRET: "dev-only-secret",
      },
      () => {
        const auth = createAuth();
        const microsoft = (
          auth.options.socialProviders as Record<string, unknown> | undefined
        )?.microsoft as Record<string, unknown> | undefined;

        expect(microsoft).toMatchObject({
          clientId: ENTRA_CLIENT,
          clientSecret: "dev-only-secret",
          tenantId: ENTRA_TENANT,
          authority: "https://login.microsoftonline.com",
          scope: ["openid", "profile", "email"],
          disableDefaultScope: true,
          disableProfilePhoto: true,
          disableImplicitSignUp: true,
          disableSignUp: true,
        });
        expect(microsoft?.clientAssertion).toBeUndefined();
        expect(typeof microsoft?.mapProfileToUser).toBe("function");
        expect(auth.options.user?.validateUserInfo).toBeTypeOf("function");
        expect(auth.options.databaseHooks?.session?.create?.before).toBeTypeOf(
          "function",
        );
        expect(auth.options.databaseHooks?.session?.create?.after).toBeTypeOf(
          "function",
        );
        expect(auth.options.account).toMatchObject({
          updateAccountOnSignIn: false,
          accountLinking: {
            enabled: false,
            disableImplicitLinking: true,
            requireLocalEmailVerified: true,
            trustedProviders: [],
          },
        });
      },
    );
  });

  it("uses a PS256 client assertion and no secret in certificate mode", () => {
    const certificate = createTestCertificate();
    try {
      withEntraEnv(
        {
          BETTER_AUTH_URL: "http://localhost:3000",
          APP_ORIGIN: "http://localhost:3000",
          ENTRA_TENANT_ID: ENTRA_TENANT,
          ENTRA_CLIENT_ID: ENTRA_CLIENT,
          ENTRA_CLIENT_CERTIFICATE: certificate.certificatePem,
          ENTRA_PRIVATE_KEY: certificate.privateKeyPem,
        },
        () => {
          const auth = createAuth();
          const microsoft = (
            auth.options.socialProviders as Record<string, unknown> | undefined
          )?.microsoft as Record<string, unknown> | undefined;

          expect(typeof microsoft?.clientAssertion).toBe("function");
          expect(microsoft?.clientSecret).toBeUndefined();
        },
      );
    } finally {
      certificate.cleanup();
    }
  });

  it("omits Microsoft when Entra is not configured outside production", () => {
    withEntraEnv(
      {
        BETTER_AUTH_URL: "http://localhost:3000",
        APP_ORIGIN: "http://localhost:3000",
      },
      () => {
        const auth = createAuth();
        expect(
          (auth.options.socialProviders as Record<string, unknown> | undefined)
            ?.microsoft,
        ).toBeUndefined();
      },
    );
  });
});
