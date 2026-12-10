import "server-only";

import {
  X509Certificate,
  createHash,
  createPrivateKey,
  createPublicKey,
  type KeyObject,
} from "node:crypto";
import { readFileSync, statSync } from "node:fs";

export class EntraConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EntraConfigError";
  }
}

export type EntraCertificateConfig = {
  mode: "certificate";
  tenantId: string;
  clientId: string;
  authority: string;
  issuer: string;
  tokenEndpoint: string;
  redirectUri: string;
  appOrigin: string;
  privateKey: KeyObject;
  certificateThumbprintSha256: string;
};

export type EntraSecretConfig = {
  mode: "secret";
  tenantId: string;
  clientId: string;
  authority: string;
  issuer: string;
  tokenEndpoint: string;
  redirectUri: string;
  appOrigin: string;
  clientSecret: string;
};

export type EntraConfig = EntraCertificateConfig | EntraSecretConfig;

const GUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_SECRET_FILE_BYTES = 256 * 1024;
const CALLBACK_PATH = "/api/auth/callback/microsoft";

let cached: EntraConfig | null | undefined;

function readValue(inlineName: string, fileName: string): string | null {
  const inline = process.env[inlineName]?.trim();
  const file = process.env[fileName]?.trim();

  if (inline && file) {
    throw new EntraConfigError(
      `${inlineName} and ${fileName} cannot both be set.`,
    );
  }
  if (!file) return inline || null;

  let size: number;
  try {
    size = statSync(file).size;
  } catch {
    throw new EntraConfigError(`${fileName} cannot be read.`);
  }
  if (size > MAX_SECRET_FILE_BYTES) {
    throw new EntraConfigError(`${fileName} is unexpectedly large.`);
  }
  try {
    return readFileSync(file, "utf8").trim();
  } catch {
    throw new EntraConfigError(`${fileName} cannot be read.`);
  }
}

function requireGuid(name: string, value: string | null): string {
  if (!value || !GUID_PATTERN.test(value)) {
    throw new EntraConfigError(
      `${name} must be a concrete Microsoft Entra tenant GUID.`,
    );
  }
  return value.toLowerCase();
}

function normalizeOrigin(name: string, raw: string | undefined): string {
  if (!raw?.trim()) {
    throw new EntraConfigError(`${name} must be set.`);
  }
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new EntraConfigError(`${name} must be a valid absolute URL.`);
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new EntraConfigError(`${name} must be a bare origin.`);
  }
  if (url.pathname !== "/" && url.pathname !== "") {
    throw new EntraConfigError(`${name} must not include a path.`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new EntraConfigError(`${name} must use http or https.`);
  }
  return url.origin;
}

function normalizeAuthority(raw: string | undefined): string {
  const value = (raw?.trim() || "https://login.microsoftonline.com").replace(
    /\/+$/,
    "",
  );
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new EntraConfigError("ENTRA_AUTHORITY must be a valid URL.");
  }
  if (url.protocol !== "https:") {
    throw new EntraConfigError("ENTRA_AUTHORITY must use https.");
  }
  if (url.search || url.hash || url.username || url.password) {
    throw new EntraConfigError("ENTRA_AUTHORITY must be a bare origin.");
  }
  if (url.pathname !== "/" && url.pathname !== "") {
    throw new EntraConfigError("ENTRA_AUTHORITY must not include a path.");
  }
  return url.origin;
}

function firstCertificateBlock(pem: string): string {
  const match = pem.match(
    /-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/,
  );
  if (!match) {
    throw new EntraConfigError(
      "ENTRA_CLIENT_CERTIFICATE must contain a PEM certificate.",
    );
  }
  return match[0];
}

function buildConfig(): EntraConfig | null {
  const isProduction = process.env.NODE_ENV === "production";
  const tenantRaw = process.env.ENTRA_TENANT_ID?.trim() ?? "";
  const clientIdRaw = process.env.ENTRA_CLIENT_ID?.trim() ?? "";
  const secret = readValue("ENTRA_CLIENT_SECRET", "ENTRA_CLIENT_SECRET_FILE");
  const certificatePemRaw = readValue(
    "ENTRA_CLIENT_CERTIFICATE",
    "ENTRA_CLIENT_CERTIFICATE_FILE",
  );
  const privateKeyPem = readValue(
    "ENTRA_PRIVATE_KEY",
    "ENTRA_PRIVATE_KEY_FILE",
  );

  const anyConfigured = Boolean(
    tenantRaw ||
    clientIdRaw ||
    secret ||
    certificatePemRaw ||
    privateKeyPem ||
    process.env.ENTRA_AUTHORITY?.trim(),
  );

  if (!anyConfigured) {
    if (isProduction) {
      throw new EntraConfigError(
        "Microsoft Entra SSO configuration is required in production.",
      );
    }
    return null;
  }

  const tenantId = requireGuid("ENTRA_TENANT_ID", tenantRaw);
  const clientId = requireGuid("ENTRA_CLIENT_ID", clientIdRaw);

  const baseUrlRaw = process.env.BETTER_AUTH_URL?.trim();
  const baseOrigin = normalizeOrigin("BETTER_AUTH_URL", baseUrlRaw);
  const appOriginRaw = process.env.APP_ORIGIN?.trim();
  if (isProduction && !appOriginRaw) {
    throw new EntraConfigError("APP_ORIGIN must be set in production.");
  }
  const appOrigin = appOriginRaw
    ? normalizeOrigin("APP_ORIGIN", appOriginRaw)
    : baseOrigin;
  if (appOrigin !== baseOrigin) {
    throw new EntraConfigError(
      "APP_ORIGIN and BETTER_AUTH_URL must be the same canonical origin.",
    );
  }
  if (isProduction && baseOrigin.startsWith("http:")) {
    throw new EntraConfigError(
      "BETTER_AUTH_URL and APP_ORIGIN must use https in production.",
    );
  }

  const authority = normalizeAuthority(process.env.ENTRA_AUTHORITY);
  const issuer = `${authority}/${tenantId}/v2.0`;
  const tokenEndpoint = `${authority}/${tenantId}/oauth2/v2.0/token`;
  const redirectUri = new URL(CALLBACK_PATH, baseOrigin).toString();

  if (certificatePemRaw || privateKeyPem) {
    if (secret) {
      throw new EntraConfigError(
        "Configure either a certificate/private key or a dev client secret, never both.",
      );
    }
    if (!certificatePemRaw || !privateKeyPem) {
      throw new EntraConfigError(
        "Certificate mode requires both ENTRA_CLIENT_CERTIFICATE and ENTRA_PRIVATE_KEY (inline or _FILE).",
      );
    }

    const certificatePem = firstCertificateBlock(certificatePemRaw);
    let certificate: X509Certificate;
    try {
      certificate = new X509Certificate(certificatePem);
    } catch {
      throw new EntraConfigError(
        "ENTRA_CLIENT_CERTIFICATE could not be parsed.",
      );
    }
    const now = Date.now();
    if (now < new Date(certificate.validFrom).getTime()) {
      throw new EntraConfigError("ENTRA_CLIENT_CERTIFICATE is not valid yet.");
    }
    if (now > new Date(certificate.validTo).getTime()) {
      throw new EntraConfigError("ENTRA_CLIENT_CERTIFICATE has expired.");
    }

    let privateKey;
    try {
      privateKey = createPrivateKey(privateKeyPem);
    } catch {
      throw new EntraConfigError("ENTRA_PRIVATE_KEY could not be parsed.");
    }
    const certificatePublicKey = certificate.publicKey.export({
      type: "spki",
      format: "der",
    });
    const privatePublicKey = createPublicKey(privateKey).export({
      type: "spki",
      format: "der",
    });
    if (!certificatePublicKey.equals(privatePublicKey)) {
      throw new EntraConfigError(
        "ENTRA_PRIVATE_KEY does not match ENTRA_CLIENT_CERTIFICATE.",
      );
    }

    return Object.freeze({
      mode: "certificate" as const,
      tenantId,
      clientId,
      authority,
      issuer,
      tokenEndpoint,
      redirectUri,
      appOrigin,
      privateKey,
      certificateThumbprintSha256: createHash("sha256")
        .update(certificate.raw)
        .digest("base64url"),
    });
  }

  if (isProduction) {
    throw new EntraConfigError(
      "Production requires ENTRA_CLIENT_CERTIFICATE and ENTRA_PRIVATE_KEY; client secrets are not allowed.",
    );
  }
  if (!secret) {
    throw new EntraConfigError(
      "Microsoft Entra SSO needs a certificate/private key or a dev client secret.",
    );
  }

  return Object.freeze({
    mode: "secret" as const,
    tenantId,
    clientId,
    authority,
    issuer,
    tokenEndpoint,
    redirectUri,
    appOrigin,
    clientSecret: secret,
  });
}

/** Lazy, fail-closed loader. Returns null only when SSO is entirely unset outside production. */
export function loadEntraConfig(): EntraConfig | null {
  if (cached === undefined) cached = buildConfig();
  return cached;
}

export function getEntraConfig(): EntraConfig {
  const config = loadEntraConfig();
  if (!config) {
    throw new EntraConfigError(
      "Microsoft Entra SSO is not configured in this environment.",
    );
  }
  return config;
}

export type EntraConfigStatus = "configured" | "disabled" | "invalid";

export function getEntraConfigStatus(): EntraConfigStatus {
  try {
    return loadEntraConfig() ? "configured" : "disabled";
  } catch {
    return "invalid";
  }
}

export function isEntraConfigured(): boolean {
  return getEntraConfigStatus() === "configured";
}

/** Test-only cache reset; never called from application code. */
export function resetEntraConfigForTests() {
  cached = undefined;
}
