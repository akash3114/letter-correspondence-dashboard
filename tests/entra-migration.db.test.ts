import { execFileSync } from "node:child_process";
import path from "node:path";
import { expect, test } from "vitest";

test("the Entra SSO migration forward/rollback rehearsal passes", () => {
  const script = path.resolve(
    process.cwd(),
    "scripts/verify-entra-migration.mjs",
  );
  const output = execFileSync(process.execPath, [script], {
    env: process.env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });

  expect(output).toContain("PASS");
}, 120_000);
