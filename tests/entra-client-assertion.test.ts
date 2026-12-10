import { createHash, createVerify, X509Certificate } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestCertificate } from "./support/entra-test-cert";

const TENANT = "11111111-1111-4111-8111-111111111111";
const CLIENT_ID = "22222222-2222-4222-8222-222222222222";
const ORIGIN = "http://localhost:3000";
const TOKEN_ENDPOINT = `https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/token`;

const certificate = createTestCertificate();
const saved: Record<string, string | undefined> = {};
const keys = [
  "NODE_ENV",
  "BETTER_AUTH_URL",
  "APP_ORIGIN",
  "ENTRA_TENANT_ID",
  "ENTRA_CLIENT_ID",
  "ENTRA_CLIENT_CERTIFICATE",
  "ENTRA_PRIVATE_KEY",
] as const;

beforeAll(() => {
  for (const key of keys) saved[key] = process.env[key];
  (process.env as Record<string, string | undefined>).NODE_ENV = "test";
  process.env.BETTER_AUTH_URL = ORIGIN;
  process.env.APP_ORIGIN = ORIGIN;
  process.env.ENTRA_TENANT_ID = TENANT;
  process.env.ENTRA_CLIENT_ID = CLIENT_ID;
  process.env.ENTRA_CLIENT_CERTIFICATE = certificate.certificatePem;
  process.env.ENTRA_PRIVATE_KEY = certificate.privateKeyPem;
});

afterAll(() => {
  for (const key of keys) {
    if (saved[key] === undefined) delete process.env[key];
    else (process.env as Record<string, string | undefined>)[key] = saved[key];
  }
  certificate.cleanup();
});

function decodePart(part: string) {
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as Record<
    string,
    unknown
  >;
}

describe("Entra PS256 client assertion", () => {
  it("signs a private_key_jwt with PS256 and the certificate x5t#S256", async () => {
    const { createEntraClientAssertion } =
      await import("@/lib/auth/entra-client-assertion");
    const { getEntraConfig } = await import("@/lib/auth/entra-config");
    const config = getEntraConfig();
    expect(config.mode).toBe("certificate");

    const assertion = await createEntraClientAssertion(config, TOKEN_ENDPOINT);
    const [encodedHeader, encodedPayload, encodedSignature] =
      assertion.split(".");
    expect(encodedHeader && encodedPayload && encodedSignature).toBeTruthy();

    const header = decodePart(encodedHeader);
    const payload = decodePart(encodedPayload);
    const cert = new X509Certificate(certificate.certificatePem);
    const expectedThumbprint = createHash("sha256")
      .update(cert.raw)
      .digest("base64url");

    expect(header).toMatchObject({
      alg: "PS256",
      typ: "JWT",
      "x5t#S256": expectedThumbprint,
    });
    expect(payload).toMatchObject({
      iss: CLIENT_ID,
      sub: CLIENT_ID,
      aud: TOKEN_ENDPOINT,
    });
    expect(typeof payload.jti).toBe("string");
    expect(payload.exp).toBeGreaterThan(payload.iat as number);
    expect(
      (payload.exp as number) - (payload.iat as number),
    ).toBeLessThanOrEqual(600);

    const verifier = createVerify("sha256");
    verifier.update(`${encodedHeader}.${encodedPayload}`);
    expect(
      verifier.verify(
        {
          key: cert.publicKey,
          padding: 6,
          saltLength: 32,
        },
        Buffer.from(encodedSignature, "base64url"),
      ),
    ).toBe(true);
    expect(assertion).not.toContain("PRIVATE KEY");
  });

  it("uses a fresh jti for every assertion", async () => {
    const { createEntraClientAssertion } =
      await import("@/lib/auth/entra-client-assertion");
    const { getEntraConfig } = await import("@/lib/auth/entra-config");
    const config = getEntraConfig();

    const first = decodePart(
      (await createEntraClientAssertion(config, TOKEN_ENDPOINT)).split(".")[1],
    );
    const second = decodePart(
      (await createEntraClientAssertion(config, TOKEN_ENDPOINT)).split(".")[1],
    );
    expect(first.jti).not.toBe(second.jti);
  });

  it("refuses to sign for a token endpoint other than the configured tenant", async () => {
    const { createEntraClientAssertion } =
      await import("@/lib/auth/entra-client-assertion");
    const { getEntraConfig } = await import("@/lib/auth/entra-config");
    const config = getEntraConfig();

    await expect(
      createEntraClientAssertion(
        config,
        "https://login.microsoftonline.com/common/oauth2/v2.0/token",
      ),
    ).rejects.toThrow(/token endpoint/i);
  });
});
