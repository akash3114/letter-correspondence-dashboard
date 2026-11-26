import Link from "next/link";
import { Suspense } from "react";
import { logoutAction } from "@/lib/auth/actions";
import { requireUser } from "@/lib/auth";
import { canManageUsers } from "@/lib/authz";

export default function ApplicationLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="min-h-screen">
      <header className="border-b">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-6 px-6 py-4">
          <Link className="font-semibold" href="/dashboard">
            Letters, Notices &amp; Claims
          </Link>
          <nav aria-label="Main navigation" className="flex items-center gap-5">
            <Link
              className="text-muted-foreground hover:text-foreground text-sm"
              href="/dashboard"
            >
              Dashboard
            </Link>
            <Suspense
              fallback={
                <span className="text-muted-foreground text-sm" role="status">
                  Loading account...
                </span>
              }
            >
              <AccountControls />
            </Suspense>
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-6 py-10">{children}</main>
    </div>
  );
}

async function AccountControls() {
  const user = await requireUser();

  return (
    <>
      {canManageUsers(user) ? (
        <Link
          className="text-muted-foreground hover:text-foreground text-sm"
          href="/admin/users"
        >
          User access
        </Link>
      ) : null}
      <span className="text-muted-foreground hidden text-sm sm:inline">
        {user.displayName}
      </span>
      <form action={logoutAction}>
        <button
          className="hover:bg-muted rounded-md border px-3 py-1.5 text-sm font-medium"
          type="submit"
        >
          Sign out
        </button>
      </form>
    </>
  );
}
