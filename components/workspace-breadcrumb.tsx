"use client";

import { usePathname } from "next/navigation";

const routeLabels = [
  { prefix: "/admin/users", label: "Users & access" },
  { prefix: "/admin/masters", label: "Master data" },
  { prefix: "/admin/workflow", label: "Workflow" },
  { prefix: "/admin/roles", label: "Roles & departments" },
  { prefix: "/admin/audit", label: "Audit log" },
  { prefix: "/admin/settings", label: "Settings" },
  { prefix: "/dashboard", label: "Claims dashboard" },
  { prefix: "/register", label: "Claims register" },
  { prefix: "/claims", label: "Claim detail" },
  { prefix: "/change-password", label: "Change password" },
] as const;

/** The rail is shared by every workspace route, so the trail follows the URL. */
export function WorkspaceBreadcrumb() {
  const pathname = usePathname();
  const current =
    routeLabels.find(
      ({ prefix }) => pathname === prefix || pathname.startsWith(`${prefix}/`),
    )?.label ?? "Workspace";

  return (
    <div className="flex min-w-0 items-center gap-2 text-sm">
      <span className="text-muted-ink font-medium">Workspace</span>
      <span aria-hidden="true" className="text-stone-300">
        /
      </span>
      <span className="text-ink truncate font-semibold">{current}</span>
    </div>
  );
}
