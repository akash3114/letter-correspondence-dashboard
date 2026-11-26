import "server-only";

import { AUTH_SETTING_DEFAULTS, parseAuthPolicy } from "./policy";

export async function getAuthPolicy() {
  const { db } = await import("@/lib/db");
  const settings = await db.setting.findMany({
    where: { key: { in: Object.keys(AUTH_SETTING_DEFAULTS) } },
    select: { key: true, value: true },
  });
  return parseAuthPolicy(settings);
}
