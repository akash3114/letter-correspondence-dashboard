import type { ReactNode } from "react";
import { Suspense } from "react";
import { cookies } from "next/headers";
import { AppSidebar } from "@/components/app-sidebar";
import { WorkspaceBreadcrumb } from "@/components/workspace-breadcrumb";
import { requireUser } from "@/lib/auth";
import { canAny, canManageUsers, canViewDashboard } from "@/lib/authz";
import { logoutAction } from "@/lib/auth/actions";
import { parseSidebarState, SIDEBAR_STATE_COOKIE } from "@/lib/ui/preferences";

// requireUser() reads the session and redirects mustChangePassword users to
// /change-password. That request-time guard cannot produce an instant UI for
// navigations arriving from the auth routes, so this layout is allowed to
// block (see node_modules/next/dist/docs/.../route-segment-config/instant.md).
// Password-change enforcement itself is unchanged.
export const instant = false;

export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<div role="status">Loading workspace...</div>}>
      <Workspace>{children}</Workspace>
    </Suspense>
  );
}

async function Workspace({ children }: { children: ReactNode }) {
  const user = await requireUser();
  // The persisted sidebar state is read here (inside the Suspense boundary) so
  // the first server render already matches the user's choice: no post-paint
  // correction and no flash between the icon rail and the labelled rail.
  const sidebarExpanded =
    parseSidebarState((await cookies()).get(SIDEBAR_STATE_COOKIE)?.value) ===
    "expanded";
  const initials = user.displayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");

  return (
    // The rail is persistent; the top bar carries identity and session actions
    // while pages own their internal hierarchy and density.
    <div className="bg-canvas min-h-screen lg:flex">
      <a
        className="bg-brand focus:outline-brand-strong sr-only z-50 rounded-lg px-4 py-2 text-sm font-semibold text-white focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:outline-2 focus:outline-offset-2"
        href="#main-content"
      >
        Skip to content
      </a>
      <AppSidebar
        canManageUsers={canManageUsers(user)}
        canViewAudit={canAny(user, "view_audit")}
        canViewDashboard={canViewDashboard(user)}
        sidebarExpanded={sidebarExpanded}
      />
      <div className="min-w-0 flex-1">
        <header className="border-line bg-surface border-b">
          <div className="mx-auto flex h-16 max-w-[1500px] items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
            <WorkspaceBreadcrumb />
            <div className="flex shrink-0 items-center gap-2.5">
              <span className="border-line bg-canvas text-muted-ink hidden max-w-36 truncate rounded-full border px-2.5 py-1 text-xs font-medium md:inline">
                {user.role.name}
              </span>
              <span className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className="bg-brand-soft text-brand-strong flex size-8 items-center justify-center rounded-full text-xs font-bold"
                >
                  {initials || "U"}
                </span>
                <span className="text-ink hidden max-w-40 truncate text-sm font-semibold sm:inline">
                  {user.displayName}
                </span>
              </span>
              <form action={logoutAction}>
                <button
                  className="border-line bg-surface text-ink focus-visible:outline-brand inline-flex h-9 items-center rounded-lg border px-3 text-xs font-semibold transition hover:border-stone-300 hover:bg-stone-50 focus-visible:outline-2 focus-visible:outline-offset-2"
                  type="submit"
                >
                  Sign out
                </button>
              </form>
            </div>
          </div>
        </header>
        <main
          className="mx-auto w-full max-w-[1500px] min-w-0 px-4 py-6 sm:px-6 sm:py-8 lg:px-8"
          id="main-content"
        >
          {children}
        </main>
      </div>
    </div>
  );
}
