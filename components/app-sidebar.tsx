"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense } from "react";
import {
  ArrowUpRight,
  Bell,
  BookOpen,
  BriefcaseBusiness,
  ChartNoAxesCombined,
  ClipboardList,
  FileText,
  FolderKanban,
  Gauge,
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
    items: [
      { href: "/dashboard", label: "Overview", icon: Gauge },
      { href: "/claims", label: "Claims", icon: BriefcaseBusiness },
      { href: "/correspondence", label: "Correspondence", icon: FileText },
      { href: "/register", label: "Claims register", icon: ClipboardList },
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

export function AppSidebar({ canManageUsers }: { canManageUsers: boolean }) {
  return (
    <aside className="border-b border-slate-200 bg-white xl:sticky xl:top-0 xl:flex xl:h-screen xl:w-[264px] xl:shrink-0 xl:flex-col xl:border-r xl:border-b-0">
      <Link
        className="flex items-center gap-3 px-5 py-5 xl:px-6"
        href="/"
        aria-label="Letters dashboard home"
      >
        <div className="flex size-10 items-center justify-center rounded-xl bg-teal-700 text-white shadow-sm shadow-teal-900/15">
          <BookOpen aria-hidden="true" size={20} strokeWidth={2} />
        </div>
        <div className="min-w-0">
          <p className="truncate text-sm font-bold tracking-tight text-slate-950">
            Letters dashboard
          </p>
          <p className="mt-0.5 text-xs text-slate-500">
            Claims & correspondence
          </p>
        </div>
      </Link>

      <nav
        aria-label="Main navigation"
        className="flex gap-1 overflow-x-auto px-3 pb-3 xl:flex-1 xl:flex-col xl:gap-4 xl:overflow-y-auto xl:px-4 xl:py-3"
      >
        <Suspense fallback={<NavigationSkeleton />}>
          <ActiveNavigation canManageUsers={canManageUsers} />
        </Suspense>
      </nav>

      <div className="hidden border-t border-slate-100 p-4 xl:block">
        <div className="rounded-xl bg-slate-50 p-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
            <ChartNoAxesCombined
              aria-hidden="true"
              className="text-teal-700"
              size={16}
            />
            One workspace, scoped access
          </div>
          <p className="mt-2 text-xs leading-5 text-slate-500">
            The same app adapts to each user&apos;s assigned permissions.
          </p>
          <div className="mt-3 flex items-center gap-1 text-[11px] font-medium text-teal-800">
            <span>Role-based access</span>
            <ArrowUpRight aria-hidden="true" size={13} />
          </div>
        </div>
        <div className="mt-3 flex items-center justify-between px-1 text-xs text-slate-500">
          <span className="flex items-center gap-2">
            <Bell aria-hidden="true" size={14} />
            Setup phase
          </span>
          <span className="size-2 rounded-full bg-amber-400" />
        </div>
      </div>
    </aside>
  );
}

function ActiveNavigation({ canManageUsers }: { canManageUsers: boolean }) {
  const pathname = usePathname();

  return navigationGroups.map((group) => (
    <div className="flex shrink-0 gap-1 xl:flex-col" key={group.label}>
      <p className="hidden px-3 pb-2 text-[10px] font-bold tracking-[0.16em] text-slate-400 uppercase xl:block">
        {group.label}
      </p>
      {group.items
        .filter(({ href }) => canManageUsers || !href.startsWith("/admin/"))
        .map(({ href, icon: Icon, label }) => {
          const isActive =
            href === "/"
              ? pathname === "/"
              : pathname === href || pathname.startsWith(`${href}/`);

          return (
            <Link
              aria-current={isActive ? "page" : undefined}
              className={`group flex min-h-10 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors ${
                isActive
                  ? "bg-teal-50 text-teal-800"
                  : "text-slate-600 hover:bg-slate-50 hover:text-slate-950"
              }`}
              href={href}
              key={href}
            >
              <Icon
                aria-hidden="true"
                className={
                  isActive
                    ? "text-teal-700"
                    : "text-slate-400 group-hover:text-slate-600"
                }
                size={18}
                strokeWidth={1.8}
              />
              <span className="whitespace-nowrap">{label}</span>
            </Link>
          );
        })}
    </div>
  ));
}

function NavigationSkeleton() {
  return (
    <div aria-hidden="true" className="flex gap-1 xl:flex-col xl:gap-6">
      {[0, 1, 2, 3].map((item) => (
        <div
          className="h-10 w-28 shrink-0 animate-pulse rounded-lg bg-slate-100 xl:w-full"
          key={item}
        />
      ))}
    </div>
  );
}
