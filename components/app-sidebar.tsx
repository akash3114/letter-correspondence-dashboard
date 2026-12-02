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
      { href: "/admin/roles", label: "Roles & departments", icon: Users },
      { href: "/admin/audit", label: "Audit log", icon: ShieldCheck },
      { href: "/admin/settings", label: "Settings", icon: Settings2 },
    ],
  },
];

const NAV_ID = "app-sidebar-navigation";

const focusClasses =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700";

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
        "border-b border-slate-200 bg-white lg:sticky lg:top-0 lg:flex lg:h-screen lg:shrink-0 lg:flex-col lg:items-center lg:border-r lg:border-b-0",
        expanded ? "lg:w-44" : "lg:w-14",
      )}
    >
      <Link
        aria-label="Claims dashboard home"
        className="flex h-10 items-center gap-2 px-3 lg:h-12 lg:w-full lg:justify-center lg:px-0"
        href="/"
        title="Claims dashboard home"
      >
        <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-teal-700 text-white shadow-sm shadow-teal-900/15 lg:size-8">
          <BookOpen aria-hidden="true" size={17} strokeWidth={2} />
        </span>
        <span
          className={cn(
            "truncate text-xs font-bold tracking-tight text-slate-950",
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
          "mx-1.5 hidden min-h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-2 text-[11px] font-medium text-slate-600 transition hover:bg-slate-50 hover:text-slate-950 lg:flex lg:w-10 lg:justify-center lg:px-0",
          expanded && "lg:w-full lg:justify-start",
          focusClasses,
        )}
        onClick={toggle}
        title={toggleLabel}
        type="button"
      >
        <CollapseIcon aria-hidden="true" size={15} />
        <span className={cn(!expanded && "lg:sr-only")}>{toggleLabel}</span>
      </button>

      <nav
        aria-label="Main navigation"
        className="flex gap-0.5 overflow-x-auto px-1.5 py-1.5 lg:flex-1 lg:flex-col lg:items-stretch lg:gap-1 lg:overflow-y-auto lg:px-1.5 lg:py-2"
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

      <div className="hidden border-t border-slate-100 p-2 lg:block">
        <span
          aria-label="Setup phase"
          className="mx-auto block size-2 rounded-full bg-amber-400"
          role="img"
          title="Setup phase"
        />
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
    <div className="flex shrink-0 gap-0.5 lg:flex-col" key={group.label}>
      <p className="sr-only">{group.label}</p>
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
                "relative flex h-9 items-center gap-2 rounded-lg px-2 text-[11px] font-medium transition-colors lg:h-10 lg:w-10 lg:justify-center lg:px-0",
                expanded && "lg:w-full lg:justify-start lg:px-2",
                isActive
                  ? "bg-teal-50 text-teal-800"
                  : "text-slate-600 hover:bg-slate-100 hover:text-slate-950",
                focusClasses,
              )}
              href={href}
              key={href}
              title={label}
            >
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute top-1.5 bottom-1.5 left-0 hidden w-0.5 rounded-r bg-teal-700 lg:block"
                />
              )}
              <Icon
                aria-hidden="true"
                className={isActive ? "text-teal-700" : "text-slate-500"}
                size={18}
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
          className="h-9 w-16 shrink-0 animate-pulse rounded-lg bg-slate-100 lg:h-10 lg:w-10"
          key={item}
        />
      ))}
    </div>
  );
}
