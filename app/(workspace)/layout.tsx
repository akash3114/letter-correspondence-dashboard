import type { ReactNode } from "react";
import { Suspense } from "react";
import { cookies } from "next/headers";
import { AppSidebar } from "@/components/app-sidebar";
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

  return (
    // Compact console shell: the rail is persistent, and the remaining chrome
    // is deliberately short so analytics start near the top of the viewport.
    // Pages own their internal density.
    <div className="min-h-screen bg-[#f4f6f9] lg:flex">
      <AppSidebar
        canManageUsers={canManageUsers(user)}
        canViewAudit={canAny(user, "view_audit")}
        canViewDashboard={canViewDashboard(user)}
        sidebarExpanded={sidebarExpanded}
      />
      <div className="min-w-0 flex-1">
        <header className="border-b border-slate-200/80 bg-white">
          <div className="mx-auto flex h-10 max-w-[1600px] items-center justify-between gap-3 px-3 sm:px-4">
            <div className="flex min-w-0 items-center gap-1.5 text-[11px]">
              <span className="font-medium text-slate-500">Workspace</span>
              <span aria-hidden="true" className="text-slate-300">
                /
              </span>
              <span className="truncate font-semibold text-slate-900">
                Claims dashboard
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <span className="hidden text-[11px] font-medium text-slate-700 sm:inline">
                {user.displayName}
              </span>
              <form action={logoutAction}>
                <button
                  className="inline-flex h-7 items-center rounded-md border border-slate-300 px-2 text-[11px] font-medium text-slate-700 transition hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
                  type="submit"
                >
                  Sign out
                </button>
              </form>
            </div>
          </div>
        </header>
        <main className="mx-auto w-full max-w-[1600px] min-w-0 px-3 py-3 sm:px-4">
          {children}
        </main>
      </div>
    </div>
  );
}
