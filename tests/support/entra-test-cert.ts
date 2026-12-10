import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export type TestCertificate = {
  certificatePem: string;
  privateKeyPem: string;
  directory: string;
  cleanup: () => void;
};

/**
 * Generates a throwaway self-signed RSA certificate for config/assertion tests.
 * The key never leaves the test process or is written to the repository.
 */
export function createTestCertificate(
  commonName = "entra-sso-test",
): TestCertificate {
  const directory = mkdtempSync(join(tmpdir(), "entra-sso-cert-"));
  const keyPath = join(directory, "key.pem");
  const certPath = join(directory, "cert.pem");
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-keyout",
      keyPath,
      "-out",
      certPath,
      "-days",
      "2",
      "-subj",
      `/CN=${commonName}`,
    ],
    { stdio: "pipe" },
  );

  return {
    certificatePem: readFileSync(certPath, "utf8"),
    privateKeyPem: readFileSync(keyPath, "utf8"),
    directory,
    cleanup: () => rmSync(directory, { recursive: true, force: true }),
  };
}
