import { describe, expect, test } from "vitest";
import { getFailedLoginState } from "@/lib/auth/lockout";

describe("login lockout", () => {
  test("locks on the fifth consecutive failure for 15 minutes", () => {
    const now = new Date("2026-11-26T00:00:00.000Z");
    const state = getFailedLoginState(4, now);

    expect(state.failedLoginCount).toBe(5);
    expect(state.lockedUntil).toEqual(new Date(now.getTime() + 15 * 60 * 1000));
  });

  test("does not lock before the configured threshold", () => {
    const state = getFailedLoginState(3, new Date());

    expect(state.failedLoginCount).toBe(4);
    expect(state.lockedUntil).toBeNull();
  });

  test("uses the configured threshold and lock duration", () => {
    const now = new Date("2026-11-26T00:00:00.000Z");
    const policy = { loginFailureThreshold: 2, loginLockoutSeconds: 120 };
    expect(getFailedLoginState(0, now, policy).lockedUntil).toBeNull();
    expect(getFailedLoginState(1, now, policy).lockedUntil).toEqual(
      new Date(now.getTime() + 120_000),
    );
  });
});
