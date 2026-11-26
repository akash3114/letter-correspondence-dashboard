import type { Action, RoleKey } from "../../generated/prisma/client";

/**
 * Default role permissions applied only when a role is first created.
 * Super Admins can change them later; re-running the seed never overwrites them.
 */
export const ROLE_DEFAULTS: Record<
  RoleKey,
  { name: string; actions: readonly Action[] }
> = {
  SUPER_ADMIN: {
    name: "Super Admin",
    actions: [
      "view",
      "create",
      "edit",
      "upload",
      "download",
      "submit",
      "verify",
      "approve",
      "close",
      "reopen",
      "reopen_request",
      "export",
      "view_audit",
      "configure",
    ],
  },
  HO_USER: {
    name: "HO User",
    actions: [
      "view",
      "create",
      "edit",
      "upload",
      "download",
      "verify",
      "approve",
      "close",
      "reopen",
      "export",
      "view_audit",
    ],
  },
  PROJECT_MANAGER: {
    name: "Project Manager",
    actions: [
      "view",
      "create",
      "edit",
      "upload",
      "download",
      "submit",
      "reopen_request",
      "export",
    ],
  },
};
