import type { RoleKey } from "@/generated/prisma/client";
import type { AdminSearchParams, AdminTab } from "./admin-access";

export const ADMIN_ROLE_FILTERS = [
  "all",
  "SUPER_ADMIN",
  "HO_USER",
  "PROJECT_MANAGER",
] as const;

export type AdminRoleFilter = (typeof ADMIN_ROLE_FILTERS)[number];

export const ADMIN_STATUS_FILTERS = ["all", "active", "inactive"] as const;

export type AdminStatusFilter = (typeof ADMIN_STATUS_FILTERS)[number];

export const ADMIN_AUTH_SOURCE_FILTERS = ["all", "LOCAL", "ENTRA"] as const;

export type AdminAuthSourceFilter = (typeof ADMIN_AUTH_SOURCE_FILTERS)[number];

export type AdminPeopleFilters = {
  q: string;
  role: AdminRoleFilter;
  status: AdminStatusFilter;
  authSource: AdminAuthSourceFilter;
  /** The person whose access panel is open, if any. */
  person: string | null;
};

export type AdminDirectoryUser = {
  id: string;
  displayName: string;
  username: string;
  email: string | null;
  authSource: "LOCAL" | "ENTRA";
  roleKey: RoleKey;
  isActive: boolean;
  mustChangePassword: boolean;
};

function first(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

export function parseAdminPeopleFilters(
  params: AdminSearchParams,
): AdminPeopleFilters {
  const rawRole = first(params.role);
  const rawStatus = first(params.status);
  const rawAuthSource = first(params.authSource);

  return {
    q: first(params.q)?.trim() ?? "",
    role: (ADMIN_ROLE_FILTERS as readonly string[]).includes(rawRole ?? "")
      ? (rawRole as AdminRoleFilter)
      : "all",
    status: (ADMIN_STATUS_FILTERS as readonly string[]).includes(
      rawStatus ?? "",
    )
      ? (rawStatus as AdminStatusFilter)
      : "all",
    authSource: (ADMIN_AUTH_SOURCE_FILTERS as readonly string[]).includes(
      rawAuthSource ?? "",
    )
      ? (rawAuthSource as AdminAuthSourceFilter)
      : "all",
    person: first(params.person)?.trim() || null,
  };
}

/** Builds a shareable people URL without low-level database identifiers. */
export function adminPeopleHref(
  input: Partial<AdminPeopleFilters> & {
    tab?: AdminTab;
    person?: string | null;
  } = {},
): string {
  const params = new URLSearchParams();
  if (input.tab === "roles") params.set("tab", "roles");

  const query = input.q?.trim();
  if (query) params.set("q", query);
  if (input.role && input.role !== "all") params.set("role", input.role);
  if (input.status && input.status !== "all") {
    params.set("status", input.status);
  }
  if (input.authSource && input.authSource !== "all") {
    params.set("authSource", input.authSource);
  }

  const person = input.person?.trim();
  if (person) params.set("person", person);

  const search = params.toString();
  return `${search ? `/admin/users?${search}` : "/admin/users"}${
    person ? "#manage-user" : ""
  }`;
}

export function filterAdminPeople<T extends AdminDirectoryUser>(
  users: readonly T[],
  filters: AdminPeopleFilters,
): T[] {
  const query = filters.q.trim().toLowerCase();

  return users.filter((user) => {
    if (filters.role !== "all" && user.roleKey !== filters.role) return false;
    if (filters.status === "active" && !user.isActive) return false;
    if (filters.status === "inactive" && user.isActive) return false;
    if (
      filters.authSource !== "all" &&
      user.authSource !== filters.authSource
    ) {
      return false;
    }
    if (!query) return true;

    return [user.displayName, user.username, user.email ?? ""].some((value) =>
      value.toLowerCase().includes(query),
    );
  });
}

export type AdminEmptyState = {
  title: string;
  body: string;
  action: string;
};

/** Plain-language empty state for the people directory. */
export function adminEmptyState(hasAnyPeople: boolean): AdminEmptyState {
  return hasAnyPeople
    ? {
        title: "No people match these filters.",
        body: "Try a different name, email, role or account status.",
        action: "Clear filters",
      }
    : {
        title: "No accounts yet.",
        body: "Create the first account with the form above. The person can change their temporary password at first sign-in.",
        action: "Add a person",
      };
}

export type AdminPeopleSummary = {
  total: number;
  active: number;
  inactive: number;
  byRole: Record<RoleKey, number>;
};

export function summarizeAdminPeople(
  users: readonly Pick<AdminDirectoryUser, "roleKey" | "isActive">[],
): AdminPeopleSummary {
  const byRole: Record<RoleKey, number> = {
    SUPER_ADMIN: 0,
    HO_USER: 0,
    PROJECT_MANAGER: 0,
  };
  let active = 0;

  for (const user of users) {
    byRole[user.roleKey] += 1;
    if (user.isActive) active += 1;
  }

  return {
    total: users.length,
    active,
    inactive: users.length - active,
    byRole,
  };
}

export type ProjectScopeGrant = {
  effect: "ALLOW" | "DENY";
  entityId: string | null;
  projectId: string | null;
  claimTypeId: string | null;
};

export type ProjectScopeSummary = {
  kind: "all" | "projects" | "none";
  count: number;
  codes: string[];
};

/** Plain-language project scope for the people directory. */
export function projectScopeSummary({
  roleKey,
  grants,
  projects,
}: {
  roleKey: RoleKey;
  grants: readonly ProjectScopeGrant[];
  projects: readonly {
    id: string;
    code: string;
    entityId?: string | null;
  }[];
}): ProjectScopeSummary {
  if (roleKey === "SUPER_ADMIN" || roleKey === "HO_USER") {
    return { kind: "all", count: projects.length, codes: [] };
  }

  const allows = grants.filter((grant) => grant.effect === "ALLOW");
  // A grant with neither an entity nor a project applies to every project,
  // including a claim-type-only grant.
  const unrestricted = allows.some(
    (grant) => !grant.entityId && !grant.projectId,
  );
  if (unrestricted) {
    return { kind: "all", count: projects.length, codes: [] };
  }

  const codeById = new Map(
    projects.map((project) => [project.id, project.code]),
  );
  const projectIds = new Set(
    allows.flatMap((grant) => (grant.projectId ? [grant.projectId] : [])),
  );
  const entityIds = new Set(
    allows.flatMap((grant) =>
      !grant.projectId && grant.entityId ? [grant.entityId] : [],
    ),
  );
  for (const project of projects) {
    if (project.entityId && entityIds.has(project.entityId)) {
      projectIds.add(project.id);
    }
  }
  const codes = [...projectIds]
    .flatMap((id) => {
      const code = codeById.get(id);
      return code ? [code] : [];
    })
    .sort();

  return codes.length === 0
    ? { kind: "none", count: 0, codes: [] }
    : { kind: "projects", count: codes.length, codes };
}
