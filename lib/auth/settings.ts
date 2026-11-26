import "server-only";

import { db } from "@/lib/db";
import { AUTH_SETTING_DEFAULTS, parseAuthPolicy } from "./policy";

export async function getAuthPolicy() {
  const settings = await db.setting.findMany({
    where: { key: { in: Object.keys(AUTH_SETTING_DEFAULTS) } },
    select: { key: true, value: true },
  });
  return parseAuthPolicy(settings);
}
