import { describe, expect, test } from "vitest";
import { parse } from "dotenv";
import { readFileSync } from "node:fs";
import {
  hashPassword,
  validatePasswordPolicy,
  verifyPassword,
} from "@/lib/auth/password";

describe("password policy and hashing", () => {
  test("ships a policy-compliant quoted seed password example", () => {
    const env = parse(readFileSync(".env.example", "utf8"));
    expect(validatePasswordPolicy(env.SEED_ADMIN_PASSWORD)).toBeNull();
  });

  test("requires at least 12 characters", () => {
    expect(validatePasswordPolicy("short")).toMatch(/12 characters/);
    expect(validatePasswordPolicy("twelve chars")).toBeNull();
  });

  test("creates verifiable Argon2id hashes", async () => {
    const password = "correct horse battery";
    const passwordHash = await hashPassword(password);

    expect(passwordHash).toMatch(/^\$argon2id\$/);
    await expect(verifyPassword(passwordHash, password)).resolves.toBe(true);
    await expect(
      verifyPassword(passwordHash, "incorrect password"),
    ).resolves.toBe(false);
  });
});
