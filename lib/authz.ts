import "server-only";

/* eslint-disable @typescript-eslint/no-unused-vars -- stub keeps the real signature */

import type { Action } from "@/generated/prisma/client";
import type { CurrentUser } from "@/lib/auth";

/*
 * TEMPORARY STUB (PLAN.md §12.1) — owned by Person A.
 * `can` allows everything and `scopeWhere` adds no filter, so the Super Admin UI can be
 * built first. Callers must still call these so real role/scope checks drop in unchanged.
 */
export type AuthzScope = {
  entityId?: string;
  projectId?: string;
  claimTypeId?: string;
};

export async function can(
  _user: CurrentUser,
  _action: Action,
  _scope?: AuthzScope,
): Promise<boolean> {
  return true;
}

export function scopeWhere(_user: CurrentUser, _action: Action) {
  return {};
}
