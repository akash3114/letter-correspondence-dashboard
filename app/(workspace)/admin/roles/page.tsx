import { Suspense } from "react";
import { notFound } from "next/navigation";
import { PageHeader, PageLoading } from "@/components/page-header";
import {
  CustomRoleForm,
  DepartmentForm,
  UserContextForm,
} from "@/components/roles/role-forms";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/authz";

export default function RolesPage() {
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <PageHeader
        eyebrow="Administration"
        title="Roles & departments"
        description="Define persistent custom roles and departments for dynamic workflow approval targets. System role identities remain unchanged."
      />
      <Suspense fallback={<PageLoading />}>
        <RoleContent />
      </Suspense>
    </div>
  );
}

async function RoleContent() {
  const user = await requireUser();
  if (user.role.key !== "SUPER_ADMIN" || !can(user, "configure")) notFound();

  const { db } = await import("@/lib/db");
  const [departments, customRoles, users] = await Promise.all([
    db.department.findMany({ orderBy: { name: "asc" } }),
    db.customRole.findMany({
      orderBy: { name: "asc" },
      include: {
        permissions: { select: { action: true } },
        scopeGrants: {
          select: {
            effect: true,
            entityId: true,
            projectId: true,
            claimTypeId: true,
            actions: true,
          },
        },
      },
    }),
    db.user.findMany({
      orderBy: { displayName: "asc" },
      select: {
        id: true,
        displayName: true,
        customRoleId: true,
        departmentId: true,
      },
    }),
  ]);

  return (
    <div className="space-y-6">
      <div className="grid gap-4 lg:grid-cols-2">
        <DepartmentForm />
        <CustomRoleForm />
      </div>

      <section
        aria-labelledby="departments-heading"
        className="overflow-hidden rounded-xl border border-slate-200 bg-white"
      >
        <h2
          className="border-b border-slate-200 px-5 py-4 font-semibold text-slate-950"
          id="departments-heading"
        >
          Departments
        </h2>
        <ul className="divide-y divide-slate-100 text-sm">
          {departments.length === 0 ? (
            <li className="px-5 py-4 text-slate-500">
              No departments configured.
            </li>
          ) : (
            departments.map((department) => (
              <li
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-3"
                key={department.id}
              >
                <span>
                  <span className="font-medium text-slate-900">
                    {department.name}
                  </span>
                  <span className="ml-2 text-slate-500">
                    {department.code ?? "—"}
                  </span>
                </span>
                <span className="text-slate-600">
                  {department.isActive ? "Active" : "Inactive"}
                </span>
              </li>
            ))
          )}
        </ul>
      </section>

      <section
        aria-labelledby="roles-heading"
        className="overflow-hidden rounded-xl border border-slate-200 bg-white"
      >
        <h2
          className="border-b border-slate-200 px-5 py-4 font-semibold text-slate-950"
          id="roles-heading"
        >
          Custom roles
        </h2>
        <ul className="divide-y divide-slate-100 text-sm">
          {customRoles.length === 0 ? (
            <li className="px-5 py-4 text-slate-500">
              No custom roles configured.
            </li>
          ) : (
            customRoles.map((role) => (
              <li className="px-5 py-3" key={role.id}>
                <span className="font-medium text-slate-900">{role.name}</span>
                <span className="ml-2 text-slate-500">{role.key}</span>
                <span className="block text-xs text-slate-600">
                  {role.permissions
                    .map((permission) => permission.action)
                    .join(", ") || "No permissions"}
                </span>
                <details className="mt-3">
                  <summary className="cursor-pointer text-sm font-medium text-teal-800">
                    Edit permissions and scopes
                  </summary>
                  <div className="mt-3">
                    <CustomRoleForm
                      actionKeys={role.permissions.map(
                        (permission) => permission.action,
                      )}
                      record={role}
                      scopeGrants={role.scopeGrants}
                    />
                  </div>
                </details>
              </li>
            ))
          )}
        </ul>
      </section>

      <section aria-labelledby="user-context-heading" className="space-y-4">
        <h2 className="font-semibold text-slate-950" id="user-context-heading">
          User context
        </h2>
        <UserContextForm
          customRoles={customRoles.map((role) => ({
            value: role.id,
            label: role.name,
          }))}
          departments={departments.map((department) => ({
            value: department.id,
            label: department.name,
          }))}
          users={users}
        />
        <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white text-sm">
          {users.map((userRow) => (
            <li
              className="flex flex-wrap justify-between gap-3 px-5 py-3"
              key={userRow.id}
            >
              <span className="font-medium text-slate-900">
                {userRow.displayName}
              </span>
              <span className="text-slate-600">
                {customRoles.find((role) => role.id === userRow.customRoleId)
                  ?.name ?? "No custom role"}{" "}
                ·{" "}
                {departments.find(
                  (department) => department.id === userRow.departmentId,
                )?.name ?? "No department"}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
