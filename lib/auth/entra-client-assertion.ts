import "server-only";

import { constants, randomUUID, sign, type KeyObject } from "node:crypto";
import type { EntraConfig } from "@/lib/auth/entra-config";

const ASSERTION_LIFETIME_SECONDS = 300;

function base64url(value: string | Buffer): string {
  return Buffer.from(value).toString("base64url");
}

function signPs256(signingInput: string, privateKey: KeyObject): string {
  return sign("sha256", Buffer.from(signingInput), {
    key: privateKey,
    padding: constants.RSA_PKCS1_PSS_PADDING,
    saltLength: constants.RSA_PSS_SALTLEN_DIGEST,
  }).toString("base64url");
}

/**
 * Creates an RFC 7523 private_key_jwt client assertion for the Microsoft Entra
 * token endpoint. The header carries the certificate's x5t#S256 thumbprint and
 * the signature is PS256, as required by the approved production credential
 * decision. The private key never leaves this function and is never logged.
 */
export async function createEntraClientAssertion(
  config: EntraConfig,
  tokenEndpoint: string,
): Promise<string> {
  if (config.mode !== "certificate") {
    throw new Error(
      "A client assertion requires Microsoft Entra certificate configuration.",
    );
  }
  if (tokenEndpoint !== config.tokenEndpoint) {
    throw new Error(
      "Refusing to sign a Microsoft Entra client assertion for an unexpected token endpoint.",
    );
  }

  const now = Math.floor(Date.now() / 1000);
  const header = {
    alg: "PS256",
    typ: "JWT",
    "x5t#S256": config.certificateThumbprintSha256,
  };
  const payload = {
    iss: config.clientId,
    sub: config.clientId,
    aud: tokenEndpoint,
    jti: randomUUID(),
    iat: now,
    nbf: now,
    exp: now + ASSERTION_LIFETIME_SECONDS,
  };
  const signingInput = `${base64url(JSON.stringify(header))}.${base64url(
    JSON.stringify(payload),
  )}`;
  return `${signingInput}.${signPs256(signingInput, config.privateKey)}`;
}

/** Better Auth's private_key_jwt getter shape. */
export function createEntraClientAssertionGetter(config: EntraConfig) {
  return ({ tokenEndpoint }: { tokenEndpoint: string }) =>
    createEntraClientAssertion(config, tokenEndpoint);
}
