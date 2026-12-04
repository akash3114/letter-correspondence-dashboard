import { ACTIONS } from "@/lib/authz";
import { SYSTEM_ROLE_LABELS } from "@/lib/admin-access";
import { CustomRoleForm, DepartmentForm } from "@/components/roles/role-forms";
import { updateRolePermissionsAction } from "./actions";
import { ActionForm } from "./forms";

export async function RolesSection(): Promise<React.JSX.Element> {
  const { db } = await import("@/lib/db");
  const [departments, customRoles, systemRoles] = await Promise.all([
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
    db.role.findMany({
      orderBy: { key: "asc" },
      include: { permissions: { orderBy: { action: "asc" } } },
    }),
  ]);

  return (
    <div className="space-y-6">
      <section
        aria-labelledby="role-setup-heading"
        className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
      >
        <h2
          className="text-lg font-semibold text-slate-950"
          id="role-setup-heading"
        >
          Role and department setup
        </h2>
        <p className="mt-1 max-w-3xl text-sm text-slate-600">
          Departments group people for approvals. Custom roles add permissions
          and scopes for specific work. System roles are the three built-in
          access levels used across the dashboard.
        </p>
        <nav aria-label="Role setup sections" className="mt-3">
          <ul className="flex flex-wrap gap-x-5 gap-y-2 text-sm font-medium">
            <li>
              <a
                className="text-teal-800 underline"
                href="#departments-heading"
              >
                Departments
              </a>
            </li>
            <li>
              <a className="text-teal-800 underline" href="#roles-heading">
                Custom roles
              </a>
            </li>
            <li>
              <a
                className="text-teal-800 underline"
                href="#system-roles-heading"
              >
                System role permissions
              </a>
            </li>
          </ul>
        </nav>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <DepartmentForm />
        <CustomRoleForm />
      </div>

      <section
        aria-labelledby="departments-heading"
        className="scroll-mt-6 overflow-hidden rounded-xl border border-slate-200 bg-white"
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
        className="scroll-mt-6 overflow-hidden rounded-xl border border-slate-200 bg-white"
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

      <section
        aria-labelledby="system-roles-heading"
        className="scroll-mt-6 space-y-4"
      >
        <div>
          <h2
            className="font-semibold text-slate-950"
            id="system-roles-heading"
          >
            System role permissions
          </h2>
          <p className="mt-1 max-w-3xl text-sm text-slate-600">
            An allow grant assigns a scope: role permissions apply throughout
            it, and listed grant actions can add permissions. Matching deny
            grants take precedence.
          </p>
        </div>
        <div className="grid gap-4 lg:grid-cols-3">
          {systemRoles.map((role) => {
            const enabled = new Set(
              role.permissions.map(({ action }) => action),
            );
            return (
              <ActionForm
                action={updateRolePermissionsAction}
                className="space-y-4 rounded-lg border p-5"
                key={role.id}
                submitAriaLabel={`Save permissions for ${SYSTEM_ROLE_LABELS[role.key]}`}
                submitLabel="Save permissions"
              >
                <input name="roleId" type="hidden" value={role.id} />
                <h3 className="font-semibold">
                  {SYSTEM_ROLE_LABELS[role.key]}
                </h3>
                <div className="grid gap-2">
                  {ACTIONS.map((action) => (
                    <label
                      className="flex items-center gap-2 text-sm"
                      key={action}
                    >
                      <input
                        defaultChecked={enabled.has(action)}
                        name="actions"
                        type="checkbox"
                        value={action}
                      />
                      {action}
                    </label>
                  ))}
                </div>
              </ActionForm>
            );
          })}
        </div>
      </section>
    </div>
  );
}
