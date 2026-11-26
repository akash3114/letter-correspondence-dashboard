import { AUTH_SETTING_DEFAULTS, type AuthPolicy } from "./policy";

export function getFailedLoginState(
  failedLoginCount: number,
  now: Date,
  policy: Pick<
    AuthPolicy,
    "loginFailureThreshold" | "loginLockoutSeconds"
  > = AUTH_SETTING_DEFAULTS,
) {
  const nextFailureCount = failedLoginCount + 1;
  const lockedUntil =
    nextFailureCount >= policy.loginFailureThreshold
      ? new Date(now.getTime() + policy.loginLockoutSeconds * 1000)
      : null;

  return { failedLoginCount: nextFailureCount, lockedUntil };
}
