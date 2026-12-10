import "server-only";

import { prismaAdapter } from "@better-auth/prisma-adapter";
import { betterAuth } from "better-auth";
import { createAuthMiddleware } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { username } from "better-auth/plugins";
import { SESSION_COOKIE_BASE_NAME } from "@/lib/auth/constants";
import { createEntraClientAssertionGetter } from "@/lib/auth/entra-client-assertion";
import { loadEntraConfig } from "@/lib/auth/entra-config";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import {
  auditEntraCallbackDenial,
  auditEntraSessionCreated,
  clampEntraSessionExpiry,
  mapEntraProfileToUser,
  validateEntraUserInfo,
} from "@/lib/auth/sso";
import { db } from "@/lib/db";

/**
 * Every provider mutation is disabled on the public route. The application
 * signs users in through `getInternalAuth()` only after its own lockout,
 * activation and password checks have passed.
 */
export const PUBLIC_DISABLED_PATHS = [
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
  // SSO, account-linking, token and email-verification surfaces are outside
  // this application's scope. Disabling them keeps the public route a session
  // reader even if a provider option later enables one of those features.
  "/sign-in/social",
  "/delete-user",
  "/delete-user/callback",
  "/link-social",
  "/unlink-account",
  "/list-accounts",
  "/refresh-token",
  "/get-access-token",
  "/verify-email",
  "/send-verification-email",
  "/set-password",
] as const;

type BetterAuthInstance = ReturnType<typeof createAuth>;

/**
 * Keep the provider's username validator in lockstep with the app login
 * contract used by the admin form and seed assignments:
 * lower-case letters, digits, dot, underscore and hyphen, 3-64 characters.
 */
const APP_USERNAME_PATTERN = /^[a-z0-9._-]{3,64}$/;

export function createAuth(overrides: { disabledPaths?: string[] } = {}) {
  const baseURL =
    process.env.BETTER_AUTH_URL?.trim() || "http://localhost:3000";
  const secret = process.env.BETTER_AUTH_SECRET;

  if (!secret) {
    throw new Error(
      "BETTER_AUTH_SECRET must be set before Better Auth can be used.",
    );
  }

  const entra = loadEntraConfig();

  return betterAuth({
    baseURL,
    secret,
    database: prismaAdapter(db, { provider: "postgresql" }),
    user: {
      modelName: "User",
      fields: {
        name: "displayName",
        email: "authEmail",
      },
      validateUserInfo: validateEntraUserInfo,
    },
    session: {
      modelName: "Session",
      fields: {
        ipAddress: "ip",
      },
      expiresIn: 604800,
      disableSessionRefresh: true,
      additionalFields: {
        authIdentity: {
          type: "string",
          required: false,
          input: false,
          returned: false,
        },
      },
    },
    account: {
      modelName: "Account",
      updateAccountOnSignIn: false,
      accountLinking: {
        enabled: false,
        disableImplicitLinking: true,
        requireLocalEmailVerified: true,
        trustedProviders: [],
      },
    },
    verification: {
      modelName: "Verification",
    },
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      requireEmailVerification: false,
      password: {
        hash: hashPassword,
        verify: ({ hash, password }) => verifyPassword(hash, password),
      },
    },
    advanced: {
      database: { generateId: "uuid" },
      cookiePrefix: "letters",
      cookies: {
        session_token: { name: SESSION_COOKIE_BASE_NAME },
      },
      useSecureCookies: process.env.NODE_ENV === "production",
      ipAddress: { ipAddressHeaders: ["x-forwarded-for"] },
    },
    ...(entra
      ? {
          socialProviders: {
            microsoft: {
              clientId: entra.clientId,
              tenantId: entra.tenantId,
              authority: entra.authority,
              scope: ["openid", "profile", "email"],
              disableDefaultScope: true,
              disableProfilePhoto: true,
              disableImplicitSignUp: true,
              disableSignUp: true,
              mapProfileToUser: mapEntraProfileToUser,
              ...(entra.mode === "certificate"
                ? {
                    clientAssertion: createEntraClientAssertionGetter(entra),
                  }
                : { clientSecret: entra.clientSecret }),
            },
          },
          databaseHooks: {
            session: {
              create: {
                before: clampEntraSessionExpiry,
                after: auditEntraSessionCreated,
              },
            },
          },
          hooks: {
            after: createAuthMiddleware(async (ctx) => {
              if (!ctx.path?.startsWith("/callback/")) return;
              await auditEntraCallbackDenial(
                ctx.context.responseHeaders?.get("location") ?? null,
              );
            }),
          },
        }
      : {}),
    plugins: [
      username({
        displayUsername: false,
        minUsernameLength: 3,
        maxUsernameLength: 64,
        usernameValidator: (value) => APP_USERNAME_PATTERN.test(value),
      }),
      nextCookies(),
    ],
    disabledPaths: overrides.disabledPaths ?? [...PUBLIC_DISABLED_PATHS],
    trustedOrigins: [process.env.APP_ORIGIN?.trim() || baseURL],
  });
}

let publicAuth: BetterAuthInstance | undefined;
let internalAuth: BetterAuthInstance | undefined;

/** Public route instance: reads sessions, exposes no provider mutation. */
export function getAuth(): BetterAuthInstance {
  publicAuth ??= createAuth();
  return publicAuth;
}

/**
 * Server-only instance used by the application login seam. Never import this
 * from a client component or the public `/api/auth` route.
 */
export function getInternalAuth(): BetterAuthInstance {
  internalAuth ??= createAuth({ disabledPaths: [] });
  return internalAuth;
}
