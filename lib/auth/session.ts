import "server-only";

import { cookies } from "next/headers";
import { SESSION_COOKIE_NAME } from "@/lib/auth/constants";
export { SESSION_COOKIE_NAME } from "@/lib/auth/constants";

export async function clearSessionCookie() {
  (await cookies()).delete(SESSION_COOKIE_NAME);
}
