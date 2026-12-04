export type NavigationCapabilities = {
  canManageUsers: boolean;
  canViewAudit: boolean;
  canViewDashboard: boolean;
};

/**
 * Single source of truth for sidebar visibility. The audit entry is checked
 * before the generic admin gate so a permission-holder does not need user
 * management rights to open it.
 */
export function isNavigationItemVisible(
  href: string,
  capabilities: NavigationCapabilities,
): boolean {
  if (href === "/dashboard") return capabilities.canViewDashboard;
  if (href === "/admin/audit") return capabilities.canViewAudit;
  if (href.startsWith("/admin/")) return capabilities.canManageUsers;
  return true;
}
