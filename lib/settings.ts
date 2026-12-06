import "server-only";

import type { z } from "zod";
import { DEFAULT_ALLOWED_FILE_EXTENSIONS } from "@/lib/validation/files";
import {
  parseSettingValue,
  SETTING_DEFINITIONS,
  type SettingKey,
} from "@/lib/workflow-config";

export type SystemSettings = {
  sessionIdleTimeoutSeconds: number;
  loginFailureThreshold: number;
  loginLockoutSeconds: number;
  maxFileSizeBytes: number;
  allowedFileExtensions: string[];
  futureDatePolicy: "warn" | "block";
};

/** Defaults mirror the seed; the runtime upload policy reads these values. */
export const SYSTEM_SETTING_DEFAULTS: SystemSettings = {
  sessionIdleTimeoutSeconds: 1800,
  loginFailureThreshold: 5,
  loginLockoutSeconds: 900,
  maxFileSizeBytes: 50 * 1024 * 1024,
  allowedFileExtensions: [...DEFAULT_ALLOWED_FILE_EXTENSIONS],
  futureDatePolicy: "warn",
};

type SettingValue<K extends SettingKey> = z.infer<
  (typeof SETTING_DEFINITIONS)[K]["schema"]
>;

/**
 * Runtime read of every registered setting. Missing keys fall back to seeded
 * defaults; invalid stored values fail explicitly rather than being ignored.
 */
export async function getSystemSettings(): Promise<SystemSettings> {
  const { db } = await import("@/lib/db");
  const rows = await db.setting.findMany({
    where: { key: { in: Object.keys(SETTING_DEFINITIONS) } },
    select: { key: true, value: true },
  });
  const byKey = new Map(rows.map((row) => [row.key, row.value]));

  function read<K extends SettingKey>(key: K): SettingValue<K> {
    const stored = byKey.get(key);
    const candidate =
      stored === undefined ? SYSTEM_SETTING_DEFAULTS[key] : stored;
    const parsed = parseSettingValue(key, candidate);
    if (!parsed.ok) {
      throw new Error(`Invalid system setting: ${key}. ${parsed.message}`);
    }
    return parsed.value;
  }

  return {
    sessionIdleTimeoutSeconds: read("sessionIdleTimeoutSeconds"),
    loginFailureThreshold: read("loginFailureThreshold"),
    loginLockoutSeconds: read("loginLockoutSeconds"),
    maxFileSizeBytes: read("maxFileSizeBytes"),
    allowedFileExtensions: read("allowedFileExtensions"),
    futureDatePolicy: read("futureDatePolicy"),
  };
}
