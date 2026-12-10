import { describe, expect, it } from "vitest";

import {
  resolveSeedAdminConfig,
  resolveSeedAdminIdentity,
  SeedAdminConfigError,
} from "@/prisma/seed/admin-config";

const TENANT = "11111111-1111-4111-8111-111111111111";
const OID = "22222222-2222-4222-8222-222222222222";

describe("seed Super Admin configuration", () => {
  it("defaults to LOCAL and keeps the existing password bootstrap", () => {
    const config = resolveSeedAdminConfig({
      SEED_ADMIN_USERNAME: " admin ",
      SEED_ADMIN_PASSWORD: "correct horse battery",
    });

    expect(config).toEqual({
      authSource: "LOCAL",
      username: "admin",
      password: "correct horse battery",
    });
  });

  it("accepts ENTRA without a password and normalizes both GUIDs", () => {
    const config = resolveSeedAdminConfig({
      SEED_ADMIN_AUTH_SOURCE: "entra",
      SEED_ADMIN_USERNAME: "Admin",
      ENTRA_TENANT_ID: TENANT.toUpperCase(),
      SEED_ADMIN_OID: OID.toUpperCase(),
    });

    expect(config).toEqual({
      authSource: "ENTRA",
      username: "admin",
      tenantId: TENANT,
      oid: OID,
    });
    expect("password" in config).toBe(false);
  });

  it("rejects an unknown auth source instead of guessing", () => {
    expect(() =>
      resolveSeedAdminConfig({
        SEED_ADMIN_AUTH_SOURCE: "MICROSOFT",
        SEED_ADMIN_USERNAME: "admin",
        ENTRA_TENANT_ID: TENANT,
        SEED_ADMIN_OID: OID,
      }),
    ).toThrow(SeedAdminConfigError);
    expect(() =>
      resolveSeedAdminConfig({ SEED_ADMIN_AUTH_SOURCE: "MICROSOFT" }),
    ).toThrow(/SEED_ADMIN_AUTH_SOURCE must be LOCAL or ENTRA/);
  });

  it("requires both tenant and oid in ENTRA mode", () => {
    expect(() =>
      resolveSeedAdminConfig({
        SEED_ADMIN_AUTH_SOURCE: "ENTRA",
        SEED_ADMIN_USERNAME: "admin",
        ENTRA_TENANT_ID: TENANT,
      }),
    ).toThrow(/SEED_ADMIN_OID is required/);
    expect(() =>
      resolveSeedAdminConfig({
        SEED_ADMIN_AUTH_SOURCE: "ENTRA",
        SEED_ADMIN_USERNAME: "admin",
        SEED_ADMIN_OID: OID,
      }),
    ).toThrow(/ENTRA_TENANT_ID is required/);
  });

  it("rejects non-GUID tenant and oid values", () => {
    expect(() =>
      resolveSeedAdminConfig({
        SEED_ADMIN_AUTH_SOURCE: "ENTRA",
        SEED_ADMIN_USERNAME: "admin",
        ENTRA_TENANT_ID: "common",
        SEED_ADMIN_OID: OID,
      }),
    ).toThrow(/ENTRA_TENANT_ID must be a GUID/);
    expect(() =>
      resolveSeedAdminConfig({
        SEED_ADMIN_AUTH_SOURCE: "ENTRA",
        SEED_ADMIN_USERNAME: "admin",
        ENTRA_TENANT_ID: TENANT,
        SEED_ADMIN_OID: "not-an-oid",
      }),
    ).toThrow(/SEED_ADMIN_OID must be a GUID/);
  });

  it("ignores Entra-only values while the bootstrap source is LOCAL", () => {
    const config = resolveSeedAdminIdentity({
      authSource: "LOCAL",
      username: "admin",
      password: "correct horse battery",
      tenantId: "not-a-guid",
      oid: "not-a-guid",
    });

    expect(config).toEqual({
      authSource: "LOCAL",
      username: "admin",
      password: "correct horse battery",
    });
  });
});
