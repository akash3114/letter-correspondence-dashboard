import { execFileSync } from "node:child_process";
import path from "node:path";
import { expect, test } from "vitest";

test("the Phase 6 migration verifier passes against the disposable test server", () => {
  const script = path.resolve(
    process.cwd(),
    "scripts/verify-phase6-migration.mjs",
  );
  const output = execFileSync(process.execPath, [script], {
    env: process.env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });

  expect(output).toContain("PASS");
}, 120_000);
