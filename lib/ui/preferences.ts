/**
 * Persisted UI preferences (sidebar state).
 *
 * The values live in cookies so the server can render the correct first paint:
 * a Client Component that corrected state after hydration would flash, and a
 * `useEffect` correction would flash after paint.
 */

export const SIDEBAR_STATE_COOKIE = "letters_sidebar_state";

/** One year, matching the other long-lived preference cookies in the app. */
const COOKIE_MAX_AGE_SECONDS = 31_536_000;

export type SidebarState = "expanded" | "collapsed";

/**
 * The rail is expanded by default so navigation names are readable without a
 * click; the toggle collapses it back to the icon rail.
 */
export const DEFAULT_SIDEBAR_STATE: SidebarState = "expanded";

const SIDEBAR_STATES: readonly string[] = ["expanded", "collapsed"];

/**
 * Untrusted cookie values never reach the DOM unvalidated: anything unexpected
 * falls back to the default so a hand-edited cookie cannot inject markup.
 */
export function parseSidebarState(value: string | undefined): SidebarState {
  return value && SIDEBAR_STATES.includes(value)
    ? (value as SidebarState)
    : DEFAULT_SIDEBAR_STATE;
}

/** Cookie attributes shared by both preferences: same-site, one year, path=/. */
export function preferenceCookieOptions() {
  return {
    httpOnly: true,
    maxAge: COOKIE_MAX_AGE_SECONDS,
    path: "/",
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
  };
}
