import { expect, test } from "vitest";
import { parseAuthPolicy } from "@/lib/auth/policy";

test("uses defaults for absent settings and configured values otherwise", () => {
  expect(
    parseAuthPolicy([{ key: "sessionIdleTimeoutSeconds", value: 120 }]),
  ).toEqual({
    sessionIdleTimeoutSeconds: 120,
    loginFailureThreshold: 5,
    loginLockoutSeconds: 900,
  });
});

test.each([0, -1, 1.5, "600", null, 604801])(
  "rejects invalid idle timeout %s",
  (value) => {
    expect(() =>
      parseAuthPolicy([{ key: "sessionIdleTimeoutSeconds", value }]),
    ).toThrow("Invalid authentication setting");
  },
);
