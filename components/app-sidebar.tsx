"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense } from "react";
import {
  BookOpen,
  BriefcaseBusiness,
  ClipboardList,
  FolderKanban,
  Settings2,
  ShieldCheck,
  Users,
  type LucideIcon,
} from "lucide-react";

type NavigationItem = {
  href: string;
  label: string;
  icon: LucideIcon;
};

const navigationGroups: { label: string; items: NavigationItem[] }[] = [
  {
    label: "Workspace",
    items: [{ href: "/dashboard", label: "Claims", icon: BriefcaseBusiness }],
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

/**
 * Persistent icon rail. The full app name and group headings stay available to
 * screen readers and on small screens, where the rail becomes a horizontal
 * navigation strip above the page.
 */
export function AppSidebar({ canManageUsers }: { canManageUsers: boolean }) {
  return (
    <aside className="border-b border-slate-200 bg-white xl:sticky xl:top-0 xl:flex xl:h-screen xl:w-14 xl:shrink-0 xl:flex-col xl:items-center xl:border-r xl:border-b-0">
      <Link
        aria-label="Claims dashboard home"
        className="flex h-10 items-center gap-2 px-3 xl:h-12 xl:w-full xl:justify-center xl:px-0"
        href="/"
        title="Claims dashboard home"
      >
        <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-teal-700 text-white shadow-sm shadow-teal-900/15 xl:size-8">
          <BookOpen aria-hidden="true" size={17} strokeWidth={2} />
        </span>
        <span className="truncate text-xs font-bold tracking-tight text-slate-950 xl:sr-only">
          Claims dashboard
        </span>
      </Link>

      <nav
        aria-label="Main navigation"
        className="flex gap-0.5 overflow-x-auto px-1.5 py-1.5 xl:flex-1 xl:flex-col xl:gap-1 xl:overflow-y-auto xl:px-1.5 xl:py-2"
      >
        <Suspense fallback={<NavigationSkeleton />}>
          <ActiveNavigation canManageUsers={canManageUsers} />
        </Suspense>
      </nav>

      <div className="hidden border-t border-slate-100 p-2 xl:block">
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

function ActiveNavigation({ canManageUsers }: { canManageUsers: boolean }) {
  const pathname = usePathname();

  return navigationGroups.map((group) => (
    <div className="flex shrink-0 gap-0.5 xl:flex-col" key={group.label}>
      <p className="sr-only">{group.label}</p>
      {group.items
        .filter(({ href }) => canManageUsers || !href.startsWith("/admin/"))
        .map(({ href, icon: Icon, label }) => {
          // The single Claims destination also covers claim detail and the
          // canonical register, which are opened as actions from the dashboard.
          const isActive =
            href === "/"
              ? pathname === "/"
              : href === "/dashboard"
                ? pathname === "/dashboard" ||
                  pathname.startsWith("/claims") ||
                  pathname.startsWith("/register")
                : pathname === href || pathname.startsWith(`${href}/`);

          return (
            <Link
              aria-current={isActive ? "page" : undefined}
              aria-label={label}
              className={`relative flex h-9 items-center gap-2 rounded-lg px-2 text-[11px] font-medium transition-colors xl:h-10 xl:w-10 xl:justify-center xl:px-0 ${
                isActive
                  ? "bg-teal-50 text-teal-800"
                  : "text-slate-600 hover:bg-slate-100 hover:text-slate-950"
              }`}
              href={href}
              key={href}
              title={label}
            >
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute top-1.5 bottom-1.5 left-0 hidden w-0.5 rounded-r bg-teal-700 xl:block"
                />
              )}
              <Icon
                aria-hidden="true"
                className={isActive ? "text-teal-700" : "text-slate-500"}
                size={18}
                strokeWidth={isActive ? 2.1 : 1.8}
              />
              <span className="whitespace-nowrap xl:sr-only">{label}</span>
            </Link>
          );
        })}
    </div>
  ));
}

function NavigationSkeleton() {
  return (
    <div aria-hidden="true" className="flex gap-1 xl:flex-col xl:gap-2">
      {[0, 1, 2, 3].map((item) => (
        <div
          className="h-9 w-16 shrink-0 animate-pulse rounded-lg bg-slate-100 xl:h-10 xl:w-10"
          key={item}
        />
      ))}
    </div>
  );
}
