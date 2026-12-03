"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense, useState } from "react";
import {
  BookOpen,
  BriefcaseBusiness,
  ClipboardList,
  FolderKanban,
  PanelLeftClose,
  PanelLeftOpen,
  Settings2,
  ShieldCheck,
  Users,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { setSidebarStateAction } from "@/lib/ui/preferences-actions";

type NavigationItem = {
  href: string;
  label: string;
  icon: LucideIcon;
};

const navigationGroups: { label: string; items: NavigationItem[] }[] = [
  {
    label: "Workspace",
    items: [
      // The Claims destination is the analytics dashboard; project managers
      // never reach it, so the entry is hidden for them.
      { href: "/dashboard", label: "Claims", icon: BriefcaseBusiness },
      { href: "/register", label: "Register", icon: ClipboardList },
    ],
  },
  {
    label: "Administration",
    items: [
      { href: "/admin/users", label: "Users & access", icon: Users },
      { href: "/admin/masters", label: "Master data", icon: FolderKanban },
      { href: "/admin/workflow", label: "Workflow", icon: ClipboardList },
      { href: "/admin/audit", label: "Audit log", icon: ShieldCheck },
      { href: "/admin/settings", label: "Settings", icon: Settings2 },
    ],
  },
];

const NAV_ID = "app-sidebar-navigation";

const focusClasses =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand";

/**
 * Persistent navigation rail. It is expanded by default so every destination is
 * readable by name, and collapses to an icon rail that keeps the same
 * information in `title`, `aria-label` and the screen-reader text. The state is
 * stored in a cookie and rendered by the server, so the first paint is already
 * correct instead of flashing from one state to the other.
 */
export function AppSidebar({
  canManageUsers,
  canViewAudit,
  canViewDashboard,
  sidebarExpanded,
}: {
  canManageUsers: boolean;
  canViewAudit: boolean;
  canViewDashboard: boolean;
  sidebarExpanded: boolean;
}) {
  const [expanded, setExpanded] = useState(sidebarExpanded);

  function toggle() {
    const next = !expanded;
    setExpanded(next);
    // Persist through a Server Function so the next request renders this state
    // without a client-side correction.
    void setSidebarStateAction(next ? "expanded" : "collapsed");
  }

  const CollapseIcon = expanded ? PanelLeftClose : PanelLeftOpen;
  const toggleLabel = expanded ? "Collapse navigation" : "Expand navigation";

  return (
    <aside
      className={cn(
        "border-line bg-surface border-b lg:sticky lg:top-0 lg:flex lg:h-screen lg:shrink-0 lg:flex-col lg:border-r lg:border-b-0",
        expanded ? "lg:w-60" : "lg:w-16",
      )}
    >
      <Link
        aria-label="Claims dashboard home"
        className={cn(
          "flex h-14 items-center gap-3 rounded-lg px-4 lg:h-16",
          expanded ? "lg:px-4" : "lg:justify-center lg:px-0",
          focusClasses,
        )}
        href="/"
        title="Claims dashboard home"
      >
        <span className="bg-brand shadow-brand/20 flex size-9 shrink-0 items-center justify-center rounded-xl text-white shadow-sm lg:size-10">
          <BookOpen aria-hidden="true" size={19} strokeWidth={2} />
        </span>
        <span
          className={cn(
            "text-ink truncate text-sm font-bold tracking-tight",
            expanded ? "lg:min-w-0" : "lg:sr-only",
          )}
        >
          Claims dashboard
        </span>
      </Link>

      <button
        aria-controls={NAV_ID}
        aria-expanded={expanded}
        className={cn(
          "border-line text-muted-ink hover:bg-canvas hover:text-ink mx-2 mt-1 hidden min-h-9 items-center gap-2 rounded-lg border px-2.5 text-xs font-semibold transition hover:border-stone-300 lg:flex lg:w-12 lg:justify-center lg:px-0",
          expanded && "lg:w-auto lg:justify-start lg:px-3",
          focusClasses,
        )}
        onClick={toggle}
        title={toggleLabel}
        type="button"
      >
        <CollapseIcon aria-hidden="true" size={16} />
        <span className={cn(!expanded && "lg:sr-only")}>{toggleLabel}</span>
      </button>

      <nav
        aria-label="Main navigation"
        className="flex gap-1 overflow-x-auto px-2 py-2 lg:flex-1 lg:flex-col lg:items-stretch lg:gap-0.5 lg:overflow-y-auto lg:px-2 lg:py-3"
        id={NAV_ID}
      >
        <Suspense fallback={<NavigationSkeleton />}>
          <ActiveNavigation
            canManageUsers={canManageUsers}
            canViewAudit={canViewAudit}
            canViewDashboard={canViewDashboard}
            expanded={expanded}
          />
        </Suspense>
      </nav>

      <div className="border-line hidden border-t p-3 lg:block">
        <div
          className={cn(
            "bg-canvas flex items-center gap-2 rounded-lg px-2.5 py-2",
            !expanded && "justify-center px-0",
          )}
        >
          <span
            aria-hidden="true"
            className="size-2 shrink-0 rounded-full bg-amber-500"
          />
          <span
            className={cn(
              "text-muted-ink text-xs font-medium",
              !expanded && "lg:sr-only",
            )}
          >
            Setup phase
          </span>
        </div>
      </div>
    </aside>
  );
}

function ActiveNavigation({
  canManageUsers,
  canViewAudit,
  canViewDashboard,
  expanded,
}: {
  canManageUsers: boolean;
  canViewAudit: boolean;
  canViewDashboard: boolean;
  expanded: boolean;
}) {
  const pathname = usePathname();

  const gateFor = (href: string): boolean => {
    if (href === "/dashboard") return canViewDashboard;
    if (href === "/admin/audit") return canViewAudit;
    if (href.startsWith("/admin/")) return canManageUsers;
    return true;
  };

  return navigationGroups.map((group) => (
    <div
      className="flex shrink-0 gap-1 lg:flex-col lg:gap-0.5"
      key={group.label}
    >
      <p
        className={cn(
          "hidden px-2 pt-3 pb-1 text-[11px] font-semibold text-stone-500 lg:block",
          !expanded && "lg:sr-only",
        )}
      >
        {group.label}
      </p>
      {group.items
        .filter(({ href }) => gateFor(href))
        .map(({ href, icon: Icon, label }) => {
          // The single Claims destination also covers claim detail, which is
          // opened as an action from the dashboard and the register.
          const isActive =
            href === "/"
              ? pathname === "/"
              : href === "/dashboard"
                ? pathname === "/dashboard" || pathname.startsWith("/claims")
                : pathname === href || pathname.startsWith(`${href}/`);

          return (
            <Link
              aria-current={isActive ? "page" : undefined}
              aria-label={label}
              className={cn(
                "relative flex h-10 items-center gap-2.5 rounded-lg px-2.5 text-sm font-medium transition-colors lg:w-12 lg:justify-center lg:px-0",
                expanded && "lg:w-auto lg:justify-start lg:px-3",
                isActive
                  ? "bg-brand shadow-brand/20 text-white shadow-sm"
                  : "text-muted-ink hover:bg-canvas hover:text-ink",
                focusClasses,
              )}
              href={href}
              key={href}
              title={label}
            >
              <Icon
                aria-hidden="true"
                className={isActive ? "text-white" : "text-stone-500"}
                size={19}
                strokeWidth={isActive ? 2.1 : 1.8}
              />
              <span
                className={cn(
                  "min-w-0 truncate whitespace-nowrap",
                  !expanded && "lg:sr-only",
                )}
              >
                {label}
              </span>
            </Link>
          );
        })}
    </div>
  ));
}

function NavigationSkeleton() {
  return (
    <div aria-hidden="true" className="flex gap-1 lg:flex-col lg:gap-2">
      {[0, 1, 2, 3].map((item) => (
        <div
          className="h-10 w-20 shrink-0 animate-pulse rounded-lg bg-stone-100 lg:h-10 lg:w-12"
          key={item}
        />
      ))}
    </div>
  );
}
