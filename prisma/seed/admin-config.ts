import {
  EntraIdentityError,
  normalizeEntraGuid,
} from "../../lib/auth/entra-user";

export type SeedAdminAuthSource = "LOCAL" | "ENTRA";

export class SeedAdminConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SeedAdminConfigError";
  }
}

export type SeedAdminIdentity =
  | { authSource: "LOCAL"; username: string; password?: string }
  | { authSource: "ENTRA"; username: string; oid: string; tenantId: string };

type SeedAdminIdentityInput = {
  authSource?: string | null;
  username?: string | null;
  password?: string | null;
  oid?: string | null;
  tenantId?: string | null;
};

function normalizeSource(raw: string | null | undefined): SeedAdminAuthSource {
  const value = raw?.trim().toUpperCase() ?? "";
  if (!value) return "LOCAL";
  if (value === "LOCAL" || value === "ENTRA") return value;
  throw new SeedAdminConfigError(
    "SEED_ADMIN_AUTH_SOURCE must be LOCAL or ENTRA.",
  );
}

/**
 * Validates the bootstrap identity. LOCAL keeps the existing password flow;
 * ENTRA requires a tenant and oid but deliberately accepts no password.
 * Validation happens before the seed opens any write, so a bad configuration
 * cannot leave partial rows behind.
 */
export function resolveSeedAdminIdentity(
  input: SeedAdminIdentityInput,
): SeedAdminIdentity {
  const authSource = normalizeSource(input.authSource);
  const username = input.username?.trim() ?? "";
  if (!username) {
    throw new SeedAdminConfigError("Super Admin username must not be empty.");
  }

  if (authSource === "LOCAL") {
    return {
      authSource,
      username,
      password: input.password ?? undefined,
    };
  }

  try {
    return {
      authSource,
      // Match createEntraIdentityUser and the login form: Entra usernames are
      // canonical lowercase so a case-different rerun finds the same user.
      username: username.toLowerCase(),
      tenantId: normalizeEntraGuid("ENTRA_TENANT_ID", input.tenantId),
      oid: normalizeEntraGuid("SEED_ADMIN_OID", input.oid),
    };
  } catch (error) {
    if (error instanceof EntraIdentityError) {
      throw new SeedAdminConfigError(error.message);
    }
    throw error;
  }
}

/** Resolves the bootstrap identity from deployment environment variables. */
export function resolveSeedAdminConfig(
  env: Record<string, string | undefined> = process.env,
): SeedAdminIdentity {
  return resolveSeedAdminIdentity({
    authSource: env.SEED_ADMIN_AUTH_SOURCE,
    username: env.SEED_ADMIN_USERNAME?.trim() || "admin",
    password: env.SEED_ADMIN_PASSWORD,
    oid: env.SEED_ADMIN_OID,
    tenantId: env.ENTRA_TENANT_ID,
  });
}
