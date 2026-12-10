import "server-only";

import { randomBytes } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { logAudit } from "@/lib/audit";
import { createCredentialAccount } from "@/lib/auth/credential-account";
import { getEntraConfig } from "@/lib/auth/entra-config";
import { hashPassword, validatePasswordPolicy } from "@/lib/auth/password";

export class SsoLinkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SsoLinkError";
  }
}

const MICROSOFT_PROVIDER_ID = "microsoft";
const CREDENTIAL_PROVIDER_ID = "credential";
const GUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const TOKEN_PREFIX_PATTERN =
  /\b(?:ghp_|github_pat_|glpat-|xox[baprs]-|sk-)[A-Za-z0-9_-]{10,}\b/i;
const JWT_PATTERN =
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/;
const BEARER_PATTERN = /\bBearer\s+[A-Za-z0-9._~+/-]{20,}=*/i;
const SECRET_ASSIGNMENT_PATTERN =
  /\b(?:access[ _-]?token|refresh[ _-]?token|id[ _-]?token|password|passwd|secret|token|client[ _-]?secret|api[ _-]?key|authorization)\s*[:=]\s*\S+/i;
const MIXED_TOKEN_PATTERN =
  /\b(?=[A-Za-z0-9_-]{32,}\b)(?=[A-Za-z0-9_-]*[A-Z])(?=[A-Za-z0-9_-]*[a-z])(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]+\b/;
const LONG_TOKEN_PATTERN = /\b[A-Za-z0-9_-]{48,}\b/;
const MAX_JUSTIFICATION_LENGTH = 500;

/**
 * Approval text is retained for audit context, but it must never carry an
 * email address, token, authorization value or secret. Reject unsafe input
 * rather than silently redacting it, so the approver knows to use a reference.
 */
export function validateApprovalJustification(raw: string | undefined): string {
  const value = (raw ?? "").normalize("NFKC").trim();
  if (value.length < 3) {
    throw new SsoLinkError("Enter the approval or exception justification.");
  }
  if (value.length > MAX_JUSTIFICATION_LENGTH) {
    throw new SsoLinkError(
      `Approval justification must be at most ${MAX_JUSTIFICATION_LENGTH} characters.`,
    );
  }
  if (
    EMAIL_PATTERN.test(value) ||
    TOKEN_PREFIX_PATTERN.test(value) ||
    JWT_PATTERN.test(value) ||
    BEARER_PATTERN.test(value) ||
    SECRET_ASSIGNMENT_PATTERN.test(value) ||
    MIXED_TOKEN_PATTERN.test(value) ||
    LONG_TOKEN_PATTERN.test(value)
  ) {
    throw new SsoLinkError(
      "Approval justification must not contain email addresses, tokens, secrets or credentials. Use a reference instead.",
    );
  }
  return value;
}

type Tx = Prisma.TransactionClient;

export type ProvisionInput = {
  actorId: string;
  username: string;
  displayName: string;
  email?: string | null;
  roleId: string;
  oid: string;
  tenantId?: string;
  justification?: string;
};

export type RelinkInput = {
  actorId: string;
  userId: string;
  oid: string;
  tenantId?: string;
  justification?: string;
};

export type ConvertToEntraInput = {
  actorId: string;
  userId: string;
  oid: string;
  tenantId?: string;
  justification: string;
};

export type ConvertToLocalInput = {
  actorId: string;
  userId: string;
  password: string;
  justification: string;
};

function configuredTenantId(): string {
  try {
    return getEntraConfig().tenantId;
  } catch {
    throw new SsoLinkError(
      "Microsoft Entra SSO is not configured in this environment.",
    );
  }
}

function assertTenantId(candidate: string | undefined): string {
  const configured = configuredTenantId();
  if (candidate && candidate.trim().toLowerCase() !== configured) {
    throw new SsoLinkError(
      "The requested tenant does not match the configured Microsoft Entra tenant.",
    );
  }
  return configured;
}

function assertOid(raw: string): string {
  const oid = raw.trim().toLowerCase();
  if (!GUID_PATTERN.test(oid)) {
    throw new SsoLinkError(
      "Enter the Microsoft Entra object ID as a GUID (xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx).",
    );
  }
  return oid;
}

function assertJustification(raw: string | undefined): string {
  return validateApprovalJustification(raw);
}

function normalizeEmail(raw: string | null | undefined): string | null {
  const value = raw?.trim().toLowerCase() ?? "";
  return value || null;
}

async function lockActiveSuperAdmins(tx: Tx) {
  await tx.$queryRaw`
    SELECT "User"."id"
    FROM "User"
    INNER JOIN "Role" ON "Role"."id" = "User"."roleId"
    WHERE "Role"."key" = 'SUPER_ADMIN' AND "User"."isActive" = TRUE
    FOR UPDATE OF "User"
  `;
}

export async function countOtherActiveLocalSuperAdmins(
  tx: Tx,
  userId: string,
): Promise<number> {
  return tx.user.count({
    where: {
      id: { not: userId },
      isActive: true,
      authSource: "LOCAL",
      role: { key: "SUPER_ADMIN" },
    },
  });
}

/**
 * Creates an app user that can only sign in through its exact Microsoft
 * account. The random Argon2id hash keeps `User.passwordHash` required without
 * ever creating a credential Account or a usable local password.
 */
export async function provisionEntraUser(tx: Tx, input: ProvisionInput) {
  const tenantId = assertTenantId(input.tenantId);
  const oid = assertOid(input.oid);
  const username = input.username.trim().toLowerCase();
  if (!username) throw new SsoLinkError("Username is required.");
  if (!input.displayName.trim()) {
    throw new SsoLinkError("Display name is required.");
  }
  const justification = input.justification
    ? validateApprovalJustification(input.justification)
    : null;

  const role = await tx.role.findUniqueOrThrow({ where: { id: input.roleId } });
  const linked = await tx.account.findUnique({
    where: {
      providerId_accountId: {
        providerId: MICROSOFT_PROVIDER_ID,
        accountId: oid,
      },
    },
    select: { userId: true },
  });
  if (linked) {
    throw new SsoLinkError(
      "That Microsoft Entra identity is already linked to another user.",
    );
  }

  const passwordHash = await hashPassword(
    randomBytes(32).toString("base64url"),
  );
  const user = await tx.user.create({
    data: {
      username,
      displayName: input.displayName.trim(),
      email: normalizeEmail(input.email),
      authEmail: null,
      emailVerified: false,
      authSource: "ENTRA",
      roleId: role.id,
      passwordHash,
      mustChangePassword: false,
    },
  });
  const account = await tx.account.create({
    data: {
      providerId: MICROSOFT_PROVIDER_ID,
      accountId: oid,
      entraTenantId: tenantId,
      userId: user.id,
    },
  });
  await logAudit(tx, {
    userId: input.actorId,
    action: "auth.sso.account.linked",
    entityType: "Account",
    entityId: account.id,
    after: { userId: user.id, providerId: MICROSOFT_PROVIDER_ID, oid },
  });
  await logAudit(tx, {
    userId: input.actorId,
    action: "auth.sso.user.provisioned",
    entityType: "User",
    entityId: user.id,
    after: {
      username,
      displayName: input.displayName.trim(),
      role: role.key,
      authSource: "ENTRA",
      oid,
      ...(justification ? { justification } : {}),
    },
  });
  return user;
}

export async function relinkEntraAccount(tx: Tx, input: RelinkInput) {
  const tenantId = assertTenantId(input.tenantId);
  const oid = assertOid(input.oid);
  const justification = input.justification
    ? validateApprovalJustification(input.justification)
    : null;

  const user = await tx.user.findUniqueOrThrow({
    where: { id: input.userId },
    include: { accounts: true, role: true },
  });
  if (user.authSource !== "ENTRA") {
    throw new SsoLinkError("Only a Microsoft Entra user can be relinked.");
  }
  const microsoft = user.accounts.filter(
    (account) => account.providerId === MICROSOFT_PROVIDER_ID,
  );
  const credential = user.accounts.filter(
    (account) => account.providerId === CREDENTIAL_PROVIDER_ID,
  );
  if (microsoft.length !== 1 || credential.length !== 0) {
    throw new SsoLinkError(
      "This user does not have exactly one Microsoft account and no credential account.",
    );
  }
  if (microsoft[0].accountId === oid) return user;

  const conflict = await tx.account.findUnique({
    where: {
      providerId_accountId: {
        providerId: MICROSOFT_PROVIDER_ID,
        accountId: oid,
      },
    },
    select: { userId: true },
  });
  if (conflict && conflict.userId !== user.id) {
    throw new SsoLinkError(
      "That Microsoft Entra identity is already linked to another user.",
    );
  }

  await tx.account.update({
    where: { id: microsoft[0].id },
    data: { accountId: oid, entraTenantId: tenantId },
  });
  await tx.session.deleteMany({ where: { userId: user.id } });
  await logAudit(tx, {
    userId: input.actorId,
    action: "auth.sso.account.relinked",
    entityType: "User",
    entityId: user.id,
    before: { oid: microsoft[0].accountId },
    after: {
      oid,
      tenantId,
      activeSessionsRevoked: true,
      ...(justification ? { justification } : {}),
    },
  });
  return user;
}

export async function convertLocalToEntra(tx: Tx, input: ConvertToEntraInput) {
  const tenantId = assertTenantId(input.tenantId);
  const oid = assertOid(input.oid);
  const justification = assertJustification(input.justification);

  await lockActiveSuperAdmins(tx);
  const user = await tx.user.findUniqueOrThrow({
    where: { id: input.userId },
    include: { accounts: true, role: true },
  });
  if (user.authSource !== "LOCAL") {
    throw new SsoLinkError("Only a local account can be converted to Entra.");
  }
  if (
    user.isActive &&
    user.role.key === "SUPER_ADMIN" &&
    (await countOtherActiveLocalSuperAdmins(tx, user.id)) === 0
  ) {
    throw new SsoLinkError(
      "At least one active local Super Admin must remain.",
    );
  }
  if (
    user.accounts.some(
      (account) => account.providerId === MICROSOFT_PROVIDER_ID,
    )
  ) {
    throw new SsoLinkError(
      "This user already has a Microsoft account. Use relink instead.",
    );
  }
  const conflict = await tx.account.findUnique({
    where: {
      providerId_accountId: {
        providerId: MICROSOFT_PROVIDER_ID,
        accountId: oid,
      },
    },
    select: { userId: true },
  });
  if (conflict) {
    throw new SsoLinkError(
      "That Microsoft Entra identity is already linked to another user.",
    );
  }

  const passwordHash = await hashPassword(
    randomBytes(32).toString("base64url"),
  );
  await tx.account.deleteMany({
    where: { userId: user.id, providerId: CREDENTIAL_PROVIDER_ID },
  });
  await tx.user.update({
    where: { id: user.id },
    data: {
      authSource: "ENTRA",
      authEmail: null,
      emailVerified: false,
      mustChangePassword: false,
      passwordHash,
      failedLoginCount: 0,
      lockedUntil: null,
    },
  });
  await tx.account.create({
    data: {
      providerId: MICROSOFT_PROVIDER_ID,
      accountId: oid,
      entraTenantId: tenantId,
      userId: user.id,
    },
  });
  await tx.session.deleteMany({ where: { userId: user.id } });
  await logAudit(tx, {
    userId: input.actorId,
    action: "auth.sso.user.converted_to_entra",
    entityType: "User",
    entityId: user.id,
    before: { authSource: "LOCAL" },
    after: {
      authSource: "ENTRA",
      oid,
      role: user.role.key,
      activeSessionsRevoked: true,
      justification,
    },
  });
  return user;
}

export async function convertEntraToLocal(tx: Tx, input: ConvertToLocalInput) {
  const justification = assertJustification(input.justification);
  const policyError = validatePasswordPolicy(input.password);
  if (policyError) throw new SsoLinkError(policyError);

  const user = await tx.user.findUniqueOrThrow({
    where: { id: input.userId },
    include: { accounts: true, role: true },
  });
  if (user.authSource !== "ENTRA") {
    throw new SsoLinkError(
      "Only a Microsoft Entra user can be converted to local.",
    );
  }
  const microsoft = user.accounts.filter(
    (account) => account.providerId === MICROSOFT_PROVIDER_ID,
  );
  if (microsoft.length !== 1) {
    throw new SsoLinkError(
      "This user does not have exactly one Microsoft account.",
    );
  }

  const passwordHash = await hashPassword(input.password);
  await tx.account.deleteMany({
    where: { userId: user.id, providerId: MICROSOFT_PROVIDER_ID },
  });
  await tx.user.update({
    where: { id: user.id },
    data: {
      authSource: "LOCAL",
      // Local username login does not depend on a provider email. Keeping this
      // null avoids a unique-email collision during an approved exception.
      authEmail: null,
      emailVerified: false,
      passwordHash,
      passwordChangedAt: null,
      mustChangePassword: true,
      failedLoginCount: 0,
      lockedUntil: null,
    },
  });
  await createCredentialAccount(tx, user.id, passwordHash);
  await tx.session.deleteMany({ where: { userId: user.id } });
  await logAudit(tx, {
    userId: input.actorId,
    action: "auth.sso.user.converted_to_local",
    entityType: "User",
    entityId: user.id,
    before: { authSource: "ENTRA", oid: microsoft[0].accountId },
    after: {
      authSource: "LOCAL",
      mustChangePassword: true,
      activeSessionsRevoked: true,
      justification,
    },
  });
  return user;
}
