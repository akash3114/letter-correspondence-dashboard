import type { ReactNode } from "react";
import { Suspense } from "react";
import { AppSidebar } from "@/components/app-sidebar";
import { requireUser } from "@/lib/auth";
import { canManageUsers } from "@/lib/authz";
import { logoutAction } from "@/lib/auth/actions";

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
  return (
    <div className="min-h-screen bg-[#f6f8fa] xl:flex">
      <AppSidebar canManageUsers={canManageUsers(user)} />
      <div className="min-w-0 flex-1">
        <header className="border-b border-slate-200/80 bg-white">
          <div className="mx-auto flex h-16 max-w-[1600px] items-center justify-between px-5 sm:px-8">
            <div className="flex items-center gap-2 text-sm">
              <span className="font-medium text-slate-500">Workspace</span>
              <span aria-hidden="true" className="text-slate-300">
                /
              </span>
              <span className="font-semibold text-slate-900">
                Letters dashboard
              </span>
            </div>
            <div className="flex items-center gap-3">
              <span className="hidden text-sm font-medium text-slate-700 sm:inline">
                {user.displayName}
              </span>
              <form action={logoutAction}>
                <button
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"
                  type="submit"
                >
                  Sign out
                </button>
              </form>
            </div>
          </div>
        </header>
        <main className="mx-auto w-full max-w-[1600px] px-5 py-8 sm:px-8 sm:py-10">
          {children}
        </main>
      </div>
    </div>
  );
}
