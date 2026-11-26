import { describe, expect, test } from "vitest";
import {
  getFailedLoginState,
  LOGIN_LOCKOUT_DURATION_MS,
  MAX_LOGIN_FAILURES,
} from "@/lib/auth/lockout";

describe("login lockout", () => {
  test("locks on the fifth consecutive failure for 15 minutes", () => {
    const now = new Date("2026-11-26T00:00:00.000Z");
    const state = getFailedLoginState(MAX_LOGIN_FAILURES - 1, now);

    expect(state.failedLoginCount).toBe(MAX_LOGIN_FAILURES);
    expect(state.lockedUntil).toEqual(
      new Date(now.getTime() + LOGIN_LOCKOUT_DURATION_MS),
    );
  });

  test("does not lock before the configured threshold", () => {
    const state = getFailedLoginState(MAX_LOGIN_FAILURES - 2, new Date());

    expect(state.failedLoginCount).toBe(MAX_LOGIN_FAILURES - 1);
    expect(state.lockedUntil).toBeNull();
  });
});
