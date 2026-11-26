import "server-only";

import { cache } from "react";
import { db } from "@/lib/db";
import type { RoleKey } from "@/generated/prisma/client";

/*
 * TEMPORARY STUB (PLAN.md §12.1) — owned by Person A.
 * Until real login/sessions land, every request runs as the seeded dev Super Admin
 * created by `scripts/dev-fixtures.ts`. Replace this file wholesale; keep the exports.
 */
export const DEV_SUPER_ADMIN_USERNAME = "superadmin";

export type CurrentUser = {
  id: string;
  username: string;
  displayName: string;
  roleKey: RoleKey;
};

export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const user = await db.user.findUnique({
    where: { username: DEV_SUPER_ADMIN_USERNAME },
    select: {
      id: true,
      username: true,
      displayName: true,
      isActive: true,
      role: { select: { key: true } },
    },
  });

  if (!user?.isActive) {
    return null;
  }

  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    roleKey: user.role.key,
  };
});

export async function requireUser(): Promise<CurrentUser> {
  const user = await getCurrentUser();

  if (!user) {
    throw new Error(
      "No signed-in user. For local development run `npm run dev:fixtures` to create the dev Super Admin.",
    );
  }

  return user;
}
