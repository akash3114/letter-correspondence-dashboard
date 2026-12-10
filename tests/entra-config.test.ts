import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createTestCertificate } from "./support/entra-test-cert";

const TENANT = "11111111-1111-4111-8111-111111111111";
const CLIENT_ID = "22222222-2222-4222-8222-222222222222";
const ORIGIN = "http://localhost:3000";

const ENV_KEYS = [
  "NODE_ENV",
  "BETTER_AUTH_URL",
  "APP_ORIGIN",
  "ENTRA_TENANT_ID",
  "ENTRA_CLIENT_ID",
  "ENTRA_AUTHORITY",
  "ENTRA_CLIENT_CERTIFICATE",
  "ENTRA_CLIENT_CERTIFICATE_FILE",
  "ENTRA_PRIVATE_KEY",
  "ENTRA_PRIVATE_KEY_FILE",
  "ENTRA_CLIENT_SECRET",
] as const;

const saved = new Map<string, string | undefined>();
for (const key of ENV_KEYS) saved.set(key, process.env[key]);

function resetEnv() {
  for (const key of ENV_KEYS) {
    const value = saved.get(key);
    if (value === undefined) delete process.env[key];
    else (process.env as Record<string, string | undefined>)[key] = value;
  }
}

const {
  EntraConfigError,
  getEntraConfig,
  getEntraConfigStatus,
  loadEntraConfig,
  resetEntraConfigForTests,
} = await import("@/lib/auth/entra-config");

const certificate = createTestCertificate();

function baseEnv() {
  (process.env as Record<string, string | undefined>).NODE_ENV = "test";
  process.env.BETTER_AUTH_URL = ORIGIN;
  process.env.APP_ORIGIN = ORIGIN;
  process.env.ENTRA_TENANT_ID = TENANT;
  process.env.ENTRA_CLIENT_ID = CLIENT_ID;
  process.env.ENTRA_CLIENT_CERTIFICATE = certificate.certificatePem;
  process.env.ENTRA_PRIVATE_KEY = certificate.privateKeyPem;
}

beforeEach(() => {
  resetEnv();
  resetEntraConfigForTests();
});

afterAll(() => {
  resetEnv();
  certificate.cleanup();
});

describe("Entra configuration loader", () => {
  it("loads a certificate configuration with an exact redirect URI and authority", () => {
    baseEnv();

    const config = getEntraConfig();

    expect(config.mode).toBe("certificate");
    if (config.mode !== "certificate")
      throw new Error("expected certificate mode");
    expect(config.tenantId).toBe(TENANT);
    expect(config.clientId).toBe(CLIENT_ID);
    expect(config.authority).toBe("https://login.microsoftonline.com");
    expect(config.redirectUri).toBe(`${ORIGIN}/api/auth/callback/microsoft`);
    expect(config.tokenEndpoint).toBe(
      `https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/token`,
    );
    expect(config.certificateThumbprintSha256).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect("clientSecret" in config).toBe(false);
  });

  it("allows a dev-only client secret but never in production", () => {
    baseEnv();
    delete process.env.ENTRA_CLIENT_CERTIFICATE;
    delete process.env.ENTRA_PRIVATE_KEY;
    process.env.ENTRA_CLIENT_SECRET = "local-dev-secret";

    expect(getEntraConfig()).toMatchObject({
      mode: "secret",
      clientSecret: "local-dev-secret",
    });
    resetEntraConfigForTests();

    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    process.env.BETTER_AUTH_URL = "https://letters.example.test";
    process.env.APP_ORIGIN = "https://letters.example.test";
    expect(() => getEntraConfig()).toThrow(EntraConfigError);
    expect(() => getEntraConfig()).toThrow(/certificate/i);
  });

  it("returns null only when SSO is entirely unconfigured outside production", () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = "test";
    process.env.BETTER_AUTH_URL = ORIGIN;
    process.env.APP_ORIGIN = ORIGIN;

    expect(loadEntraConfig()).toBeNull();
  });

  it("fails closed in production when no Entra configuration is present", () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    process.env.BETTER_AUTH_URL = "https://letters.example.test";
    process.env.APP_ORIGIN = "https://letters.example.test";

    expect(() => getEntraConfig()).toThrow(EntraConfigError);
    expect(() => getEntraConfig()).toThrow(/required/i);
  });

  it("rejects a partial configuration instead of silently disabling SSO", () => {
    baseEnv();
    delete process.env.ENTRA_CLIENT_ID;

    expect(() => getEntraConfig()).toThrow(EntraConfigError);
    expect(getEntraConfigStatus()).toBe("invalid");
  });

  it("distinguishes intentionally disabled SSO from invalid configuration", () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = "test";
    process.env.BETTER_AUTH_URL = ORIGIN;
    process.env.APP_ORIGIN = ORIGIN;
    expect(getEntraConfigStatus()).toBe("disabled");
    resetEntraConfigForTests();

    baseEnv();
    delete process.env.ENTRA_TENANT_ID;
    expect(getEntraConfigStatus()).toBe("invalid");
  });

  it("rejects a tenant value that is not a concrete GUID", () => {
    baseEnv();
    process.env.ENTRA_TENANT_ID = "common";

    expect(() => getEntraConfig()).toThrow(/tenant/i);
  });

  it("rejects an origin mismatch and a non-canonical production URL", () => {
    baseEnv();
    process.env.APP_ORIGIN = "http://localhost:3001";

    expect(() => getEntraConfig()).toThrow(/origin/i);
    resetEntraConfigForTests();

    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    process.env.BETTER_AUTH_URL = "http://letters.example.test";
    process.env.APP_ORIGIN = "http://letters.example.test";
    expect(() => getEntraConfig()).toThrow(/https/i);
  });

  it("rejects a certificate and private key that do not match", () => {
    baseEnv();
    const other = createTestCertificate("other-key");
    try {
      process.env.ENTRA_PRIVATE_KEY = other.privateKeyPem;
      expect(() => getEntraConfig()).toThrow(/private key|does not match/i);
    } finally {
      other.cleanup();
    }
  });

  it("supports _FILE variants without including file contents in errors", () => {
    baseEnv();
    delete process.env.ENTRA_CLIENT_CERTIFICATE;
    delete process.env.ENTRA_PRIVATE_KEY;
    process.env.ENTRA_CLIENT_CERTIFICATE_FILE = `${certificate.directory}/cert.pem`;
    process.env.ENTRA_PRIVATE_KEY_FILE = `${certificate.directory}/key.pem`;

    const config = getEntraConfig();
    expect(config.mode).toBe("certificate");
    expect(JSON.stringify(config)).not.toContain("PRIVATE KEY");
    expect(JSON.stringify(config)).not.toContain("BEGIN CERTIFICATE");
  });

  it("rejects secret and certificate modes configured together", () => {
    baseEnv();
    process.env.ENTRA_CLIENT_SECRET = "both";

    expect(() => getEntraConfig()).toThrow(EntraConfigError);
  });
});
