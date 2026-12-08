"use server";

import { cookies } from "next/headers";
import {
  parseSidebarState,
  preferenceCookieOptions,
  SIDEBAR_STATE_COOKIE,
  type SidebarState,
} from "./preferences";

/**
 * Server Function that persists the sidebar state. It only ever writes the two
 * fixed, validated values — never anything derived from a request — so it cannot
 * be used to set an arbitrary cookie.
 */
export async function setSidebarStateAction(value: string): Promise<void> {
  const state: SidebarState = parseSidebarState(value);
  (await cookies()).set(SIDEBAR_STATE_COOKIE, state, preferenceCookieOptions());
}
