export const MAX_LOGIN_FAILURES = 5;
export const LOGIN_LOCKOUT_DURATION_MS = 15 * 60 * 1000;

export function getFailedLoginState(failedLoginCount: number, now: Date) {
  const nextFailureCount = failedLoginCount + 1;
  const lockedUntil =
    nextFailureCount >= MAX_LOGIN_FAILURES
      ? new Date(now.getTime() + LOGIN_LOCKOUT_DURATION_MS)
      : null;

  return { failedLoginCount: nextFailureCount, lockedUntil };
}
