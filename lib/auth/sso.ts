import "server-only";

import type {
  ValidateUserInfoResult,
  ValidateUserInfoSource,
} from "better-auth";
import { db } from "@/lib/db";
import { getEntraConfig } from "@/lib/auth/entra-config";

export const SSO_SESSION_MAX_AGE_SECONDS = 48 * 60 * 60;
const SSO_SESSION_MAX_AGE_MS = SSO_SESSION_MAX_AGE_SECONDS * 1000;
export const ENTRA_PLACEHOLDER_DOMAIN = "entra.placeholder.invalid";

const GUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type SsoUser = {
  id?: unknown;
  email?: unknown;
  [key: string]: unknown;
};

type SsoValidationInput = {
  user: SsoUser;
  source: ValidateUserInfoSource;
};

type ValidatedEntraIdentity = {
  userId: string;
  accountId: string;
  tenantId: string;
};

/**
 * The same endpoint context is passed to `user.validateUserInfo` and
 * `databaseHooks.session.create.before` by Better Auth 1.7.29. Carrying the
 * validated identity on that request-scoped object binds the Account checked
 * during validation to the session created moments later.
 */
const validatedEntraIdentities = new WeakMap<object, ValidatedEntraIdentity>();

function requestScopeKeys(context: unknown): object[] {
  // The endpoint context object is per request. Do not key on
  // `context.context`: that is the shared AuthContext for the auth instance.
  return context && typeof context === "object" ? [context] : [];
}

function rememberValidatedIdentity(
  context: unknown,
  identity: ValidatedEntraIdentity,
) {
  for (const key of requestScopeKeys(context)) {
    validatedEntraIdentities.set(key, identity);
  }
}

function getValidatedIdentity(context: unknown) {
  for (const key of requestScopeKeys(context)) {
    const identity = validatedEntraIdentities.get(key);
    if (identity) return identity;
  }
  return undefined;
}

function clearValidatedIdentity(context: unknown) {
  for (const key of requestScopeKeys(context)) {
    validatedEntraIdentities.delete(key);
  }
}

export function entraIdentityBinding(accountId: string, tenantId: string) {
  return `microsoft:${accountId.toLowerCase()}:${tenantId.toLowerCase()}`;
}

function deny(reason: string): ValidateUserInfoResult {
  return { error: "sso_denied", errorDescription: reason };
}

async function auditDenial(reason: string, userId?: string) {
  try {
    await db.auditEvent.create({
      data: {
        userId: userId ?? null,
        action: "auth.sso.login.denied",
        entityType: "User",
        entityId: userId ?? null,
        meta: { reason },
      },
    });
  } catch {
    // Best-effort only: an audit write failure must not change the decision.
  }
}

/**
 * Reject-only gate for every Better Auth provisioning/link/sign-in path.
 * It never creates or mutates an identity. The source profile is the raw
 * Microsoft ID-token claim set returned by the authenticated token endpoint;
 * the authorization-code flow does not verify the ID token signature itself,
 * so tenant, issuer, audience and oid are checked here as well as by the
 * provider's concrete-tenant configuration.
 */
export async function validateEntraUserInfo(
  { user, source }: SsoValidationInput,
  context?: object,
): Promise<void | ValidateUserInfoResult> {
  clearValidatedIdentity(context);

  const candidateUserId =
    typeof user.id === "string" && GUID_PATTERN.test(user.id)
      ? user.id
      : undefined;

  if (
    source.method !== "oauth" ||
    source.oauth?.providerId !== "microsoft" ||
    source.action !== "sign-in"
  ) {
    await auditDenial("unsupported_identity_source", candidateUserId);
    return deny("unsupported_identity_source");
  }

  const profile = source.oauth.profile;
  if (!profile || typeof profile !== "object") {
    await auditDenial("missing_profile", candidateUserId);
    return deny("missing_profile");
  }

  let config;
  try {
    config = getEntraConfig();
  } catch {
    await auditDenial("config_unavailable", candidateUserId);
    return deny("config_unavailable");
  }

  const tid = typeof profile.tid === "string" ? profile.tid.toLowerCase() : "";
  if (tid !== config.tenantId) {
    await auditDenial("tenant_mismatch", candidateUserId);
    return deny("tenant_mismatch");
  }

  if (profile.iss !== config.issuer) {
    await auditDenial("issuer_mismatch", candidateUserId);
    return deny("issuer_mismatch");
  }

  const audience = profile.aud;
  const audienceMatches = Array.isArray(audience)
    ? audience.includes(config.clientId)
    : audience === config.clientId;
  if (!audienceMatches) {
    await auditDenial("audience_mismatch", candidateUserId);
    return deny("audience_mismatch");
  }

  const oid =
    typeof profile.oid === "string" ? profile.oid.trim().toLowerCase() : "";
  if (!GUID_PATTERN.test(oid)) {
    await auditDenial("oid_invalid", candidateUserId);
    return deny("oid_invalid");
  }

  const localUserId = candidateUserId ?? "";
  if (!GUID_PATTERN.test(localUserId)) {
    await auditDenial("user_unresolved");
    return deny("user_unresolved");
  }

  const account = await db.account.findUnique({
    where: {
      providerId_accountId: { providerId: "microsoft", accountId: oid },
    },
    select: { id: true, userId: true, entraTenantId: true },
  });
  if (!account || account.userId !== localUserId) {
    await auditDenial("account_not_linked", localUserId);
    return deny("account_not_linked");
  }
  if (account.entraTenantId !== config.tenantId) {
    await auditDenial("account_tenant_mismatch", localUserId);
    return deny("account_tenant_mismatch");
  }

  const [microsoftCount, credentialCount, userRecord] = await Promise.all([
    db.account.count({
      where: { userId: localUserId, providerId: "microsoft" },
    }),
    db.account.count({
      where: { userId: localUserId, providerId: "credential" },
    }),
    db.user.findUnique({
      where: { id: localUserId },
      select: {
        id: true,
        isActive: true,
        authSource: true,
        authEmail: true,
      },
    }),
  ]);

  if (microsoftCount !== 1) {
    await auditDenial("account_count_invalid", localUserId);
    return deny("account_count_invalid");
  }
  if (credentialCount !== 0) {
    await auditDenial("credential_account_present", localUserId);
    return deny("credential_account_present");
  }
  if (!userRecord || !userRecord.isActive) {
    await auditDenial("user_inactive", localUserId);
    return deny("user_inactive");
  }
  if (userRecord.authSource !== "ENTRA") {
    await auditDenial("auth_source_not_entra", localUserId);
    return deny("auth_source_not_entra");
  }
  if (userRecord.authEmail !== null) {
    await auditDenial("provider_email_persisted", localUserId);
    return deny("provider_email_persisted");
  }

  rememberValidatedIdentity(context, {
    userId: localUserId,
    accountId: oid,
    tenantId: config.tenantId,
  });
  return;
}

/** Deterministic, non-deliverable placeholder used only inside the OAuth flow. */
export function entraPlaceholderEmail(oid: string): string {
  return `${oid}@${ENTRA_PLACEHOLDER_DOMAIN}`;
}

/**
 * The callback requires a non-empty email before it reaches the linked-account
 * branch. Managed Entra users may omit email, so this mapper supplies a
 * deterministic placeholder. An existing linked Account does not persist it:
 * `updateAccountOnSignIn` and `overrideUserInfoOnSignIn` are both false.
 */
export function mapEntraProfileToUser(
  profile: Record<string, unknown>,
): Record<string, unknown> {
  const email =
    typeof profile.email === "string" && profile.email.trim()
      ? profile.email.trim()
      : null;
  const oid =
    typeof profile.oid === "string" && profile.oid.trim()
      ? profile.oid.trim()
      : "unresolved-oid";
  return { email: email ?? entraPlaceholderEmail(oid) };
}

export function entraSessionCap(createdAt: Date): Date {
  return new Date(createdAt.getTime() + SSO_SESSION_MAX_AGE_MS);
}

export function isEntraSessionExpired(createdAt: Date, now = new Date()) {
  return now.getTime() >= entraSessionCap(createdAt).getTime();
}

type SessionShape = {
  userId: string;
  createdAt: Date;
  expiresAt: Date;
  [key: string]: unknown;
};

/**
 * Provider session-create hook: atomically revalidate the identity checked by
 * `validateUserInfo`, bind it to the session and clamp an Entra session's
 * expiry to 48 hours from its immutable `createdAt`. Local sessions created
 * through the local login path have no provider marker and remain untouched.
 * A local user converted to Entra, an Entra user converted to local, a relink
 * or a deactivation between validation and session creation aborts issuance.
 */
export async function clampEntraSessionExpiry(
  session: SessionShape,
  context?: object | null,
) {
  const marker = getValidatedIdentity(context);

  const [user, accounts] = await Promise.all([
    db.user.findUnique({
      where: { id: session.userId },
      select: { authSource: true, isActive: true },
    }),
    db.account.findMany({
      where: {
        userId: session.userId,
        providerId: { in: ["microsoft", "credential"] },
      },
      select: { providerId: true, accountId: true, entraTenantId: true },
    }),
  ]);

  if (!user) return false;
  if (user.authSource === "LOCAL") {
    // A provider marker on a now-local user means conversion raced the session
    // creation; a normal local login has no provider marker.
    return marker ? false : undefined;
  }

  if (!user.isActive || !marker || marker.userId !== session.userId) {
    return false;
  }
  const microsoft = accounts.filter(
    (account) => account.providerId === "microsoft",
  );
  const credential = accounts.filter(
    (account) => account.providerId === "credential",
  );
  if (
    microsoft.length !== 1 ||
    credential.length !== 0 ||
    microsoft[0].accountId !== marker.accountId ||
    microsoft[0].entraTenantId !== marker.tenantId
  ) {
    return false;
  }

  const cap = entraSessionCap(session.createdAt);
  const expiresAt =
    session.expiresAt.getTime() <= cap.getTime() ? session.expiresAt : cap;
  return {
    data: {
      ...session,
      expiresAt,
      authIdentity: entraIdentityBinding(marker.accountId, marker.tenantId),
    },
  };
}

/**
 * Best-effort denial audit for callback errors that happen before
 * `validateUserInfo` can run (unknown oid, signup disabled, state/code
 * failures). `validateUserInfo` already audits its own denials, so the
 * `sso_denied` wrapper code is skipped to avoid duplicate events.
 */
export async function auditEntraCallbackDenial(location: string | null) {
  if (!location) return;
  let error: string | null = null;
  try {
    error = new URL(location, "http://localhost").searchParams.get("error");
  } catch {
    return;
  }
  if (!error || error === "sso_denied") return;
  const reason = /^[a-z0-9_]{1,64}$/.test(error) ? error : "callback_error";
  try {
    await db.auditEvent.create({
      data: {
        action: "auth.sso.login.denied",
        entityType: "User",
        meta: { reason, stage: "callback" },
      },
    });
  } catch {
    // Best-effort only: audit failure must not change the callback response.
  }
}

/** Best-effort success audit written after a provider session is created. */
export async function auditEntraSessionCreated(session: { userId: string }) {
  try {
    const user = await db.user.findUnique({
      where: { id: session.userId },
      select: { authSource: true },
    });
    if (user?.authSource !== "ENTRA") return;
    await db.auditEvent.create({
      data: {
        userId: session.userId,
        action: "auth.sso.login.succeeded",
        entityType: "User",
        entityId: session.userId,
      },
    });
  } catch {
    // Best-effort only: audit failure must not break a successful login.
  }
}
