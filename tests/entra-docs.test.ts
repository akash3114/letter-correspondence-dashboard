import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

function read(path: string) {
  return readFileSync(join(process.cwd(), path), "utf8");
}

const docs = read("docs/entra-sso.md");
const env = read(".env.example");
const compose = read("docker-compose.yml");
const plan = read("PLAN.md");
const runbook = read("docs/operator-runbook.md");
const readme = read("README.md");

describe("Entra SSO operator documentation", () => {
  it("covers identity, certificate, rotation, governance and handoff", () => {
    for (const phrase of [
      "oid",
      "x5t#S256",
      "PS256",
      "Conditional Access",
      "Certificate rotation",
      "Local exception register",
      "Session.authIdentity",
      "BEFORE INSERT",
      "NOT VERIFIED",
      "entra-sso-rollback.sql",
    ]) {
      expect(docs.toLowerCase()).toContain(phrase.toLowerCase());
    }
  });

  it("documents runtime-only configuration and no public secret", () => {
    expect(env).toContain("ENTRA_TENANT_ID");
    expect(env).toContain("ENTRA_CLIENT_CERTIFICATE_FILE");
    expect(env).toContain("ENTRA_PRIVATE_KEY_FILE");
    expect(env).toContain("rejected in production");
    expect(env).not.toContain("NEXT_PUBLIC_");
    expect(compose).toContain("ENTRA_CLIENT_CERTIFICATE_FILE");
    expect(compose).toContain("Runtime-only");
    const buildArgs = compose.slice(
      compose.indexOf("args:"),
      compose.indexOf("environment:", compose.indexOf("args:")),
    );
    expect(buildArgs).not.toContain("ENTRA_");
  });

  it("documents both Super Admin bootstrap modes and the Entra-only recovery risk", () => {
    for (const text of [docs, env, compose, runbook, readme]) {
      expect(text).toContain("SEED_ADMIN_AUTH_SOURCE");
    }
    expect(docs).toContain("Bootstrap the first Super Admin in ENTRA mode");
    expect(docs).toContain("SEED_ADMIN_OID");
    expect(docs).toContain("no local break-glass");
    expect(env).toContain("SEED_ADMIN_AUTH_SOURCE=LOCAL");
    expect(env).toContain("SEED_ADMIN_OID");
    expect(env).toContain("placeholder");
    expect(compose).toContain(
      "SEED_ADMIN_AUTH_SOURCE: ${SEED_ADMIN_AUTH_SOURCE:-LOCAL}",
    );
    expect(runbook).toContain("ENTRA-only recovery risk");
    expect(readme).toContain("SEED_ADMIN_AUTH_SOURCE=ENTRA");
  });

  it("links the approved decisions into the plan and operator runbook", () => {
    expect(plan).toContain("6B. Approved Microsoft Entra SSO decisions");
    expect(runbook).toContain("## 5A. Microsoft Entra SSO");
  });
});
