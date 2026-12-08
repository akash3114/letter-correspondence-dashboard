export const AUTH_SETTING_DEFAULTS = {
  sessionIdleTimeoutSeconds: 30 * 60,
  loginFailureThreshold: 5,
  loginLockoutSeconds: 15 * 60,
} as const;

export const MAX_SESSION_IDLE_TIMEOUT_SECONDS = 7 * 24 * 60 * 60;

export type AuthPolicy = {
  sessionIdleTimeoutSeconds: number;
  loginFailureThreshold: number;
  loginLockoutSeconds: number;
};

const limits: Record<keyof AuthPolicy, readonly [number, number]> = {
  sessionIdleTimeoutSeconds: [60, MAX_SESSION_IDLE_TIMEOUT_SECONDS],
  loginFailureThreshold: [1, 100],
  loginLockoutSeconds: [60, MAX_SESSION_IDLE_TIMEOUT_SECONDS],
};

export function parseAuthPolicy(
  settings: { key: string; value: unknown }[],
): AuthPolicy {
  const policy: AuthPolicy = { ...AUTH_SETTING_DEFAULTS };
  for (const setting of settings) {
    if (!Object.hasOwn(limits, setting.key)) continue;
    const key = setting.key as keyof AuthPolicy;
    const [min, max] = limits[key];
    if (
      typeof setting.value !== "number" ||
      !Number.isInteger(setting.value) ||
      setting.value < min ||
      setting.value > max
    ) {
      throw new Error(`Invalid authentication setting: ${key}`);
    }
    policy[key] = setting.value;
  }
  return policy;
}
