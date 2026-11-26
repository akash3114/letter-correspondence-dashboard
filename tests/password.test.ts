import { describe, expect, test } from "vitest";
import {
  hashPassword,
  validatePasswordPolicy,
  verifyPassword,
} from "@/lib/auth/password";

describe("password policy and hashing", () => {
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
