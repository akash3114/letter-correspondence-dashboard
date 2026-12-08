import type { RoleKey } from "@/generated/prisma/client";

export const ADMIN_TABS = ["people", "roles"] as const;

export type AdminTab = (typeof ADMIN_TABS)[number];

export type AdminSearchParams = Record<string, string | string[] | undefined>;

export const SYSTEM_ROLE_LABELS: Record<RoleKey, string> = {
  SUPER_ADMIN: "Super Admin",
  HO_USER: "HO User",
  PROJECT_MANAGER: "Project Manager",
};

export function parseAdminTab(value: string | string[] | undefined): AdminTab {
  const first = Array.isArray(value) ? value[0] : value;
  return first === "roles" ? "roles" : "people";
}

export function adminUsersHref(tab: AdminTab): string {
  return tab === "roles" ? "/admin/users?tab=roles" : "/admin/users";
}

/**
 * Legacy /admin/roles -> /admin/users?tab=roles: preserve every non-empty
 * query value in order, drop any existing tab, and append the roles tab once.
 */
export function legacyRolesRedirectHref(
  searchParams: AdminSearchParams,
): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(searchParams)) {
    if (key === "tab") continue;
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item) params.append(key, item);
    }
  }
  params.append("tab", "roles");
  return `/admin/users?${params.toString()}`;
}
