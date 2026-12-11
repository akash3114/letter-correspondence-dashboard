import { randomBytes } from "node:crypto";

import type { Prisma } from "../../generated/prisma/client";
import { hashPassword } from "./password";

export const MICROSOFT_PROVIDER_ID = "microsoft";
export const CREDENTIAL_PROVIDER_ID = "credential";
export const ENTRA_GUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class EntraIdentityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EntraIdentityError";
  }
}

type Tx = Prisma.TransactionClient;

/** Validates and canonicalizes an Entra GUID (tenant ID or user oid). */
export function normalizeEntraGuid(
  label: string,
  raw: string | null | undefined,
): string {
  const value = raw?.trim().toLowerCase() ?? "";
  if (!value) {
    throw new EntraIdentityError(`${label} is required.`);
  }
  if (!ENTRA_GUID_PATTERN.test(value)) {
    throw new EntraIdentityError(
      `${label} must be a GUID (xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx).`,
    );
  }
  return value;
}

/** Finds the single Microsoft account already linked to a canonical oid. */
export function findEntraAccountByOid(tx: Tx, oid: string) {
  return tx.account.findUnique({
    where: {
      providerId_accountId: {
        providerId: MICROSOFT_PROVIDER_ID,
        accountId: oid,
      },
    },
    select: { id: true, userId: true, entraTenantId: true },
  });
}

export type CreateEntraIdentityUserInput = {
  username: string;
  displayName: string;
  email?: string | null;
  roleId: string;
  oid: string;
  tenantId: string;
  customRoleId?: string | null;
  departmentId?: string | null;
};

/**
 * Single source of truth for a new Entra-backed user: an undisclosed random
 * Argon2id hash, `authEmail = null`, no credential Account, and exactly one
 * Microsoft Account bound to the exact oid and tenant. Callers own transaction
 * boundaries and audit events; this helper has no actor dependency.
 */
export async function createEntraIdentityUser(
  tx: Tx,
  input: CreateEntraIdentityUserInput,
) {
  const tenantId = normalizeEntraGuid(
    "Microsoft Entra tenant ID",
    input.tenantId,
  );
  const oid = normalizeEntraGuid("Microsoft Entra object ID", input.oid);
  const username = input.username.trim().toLowerCase();
  if (!username) throw new EntraIdentityError("Username is required.");
  const displayName = input.displayName.trim();
  if (!displayName) {
    throw new EntraIdentityError("Display name is required.");
  }

  const linked = await findEntraAccountByOid(tx, oid);
  if (linked) {
    throw new EntraIdentityError(
      "That Microsoft Entra identity is already linked to another user.",
    );
  }

  const passwordHash = await hashPassword(
    randomBytes(32).toString("base64url"),
  );
  const user = await tx.user.create({
    data: {
      username,
      displayName,
      email: input.email?.trim().toLowerCase() || null,
      authEmail: null,
      emailVerified: false,
      authSource: "ENTRA",
      roleId: input.roleId,
      customRoleId: input.customRoleId ?? null,
      departmentId: input.departmentId ?? null,
      isActive: true,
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
  return { user, account, oid, tenantId };
}
