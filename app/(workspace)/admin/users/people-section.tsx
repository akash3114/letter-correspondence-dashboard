import { mergeEffectiveAccess } from "@/lib/authz";
import { SYSTEM_ROLE_LABELS } from "@/lib/admin-access";
import { AccessPreview } from "./access-preview";
import {
  createScopeGrantAction,
  createUserAction,
  deleteScopeGrantAction,
  resetUserPasswordAction,
  updateUserAction,
} from "./actions";
import { ActionForm, ScopeGrantForm } from "./forms";

function Field({
  label,
  name,
  type = "text",
  required = false,
  minLength,
  pattern,
  title,
}: {
  label: string;
  name: string;
  type?: string;
  required?: boolean;
  minLength?: number;
  pattern?: string;
  title?: string;
}) {
  return (
    <label className="grid gap-1.5 text-sm">
      <span className="font-medium">{label}</span>
      <input
        className="bg-background rounded-md border px-3 py-2"
        minLength={minLength}
        name={name}
        pattern={pattern}
        required={required}
        title={title}
        type={type}
      />
    </label>
  );
}

export async function PeopleSection(): Promise<React.JSX.Element> {
  const { db } = await import("@/lib/db");
  const [
    users,
    roles,
    customRoles,
    departments,
    entities,
    projects,
    claimTypes,
  ] = await Promise.all([
    db.user.findMany({
      orderBy: { username: "asc" },
      select: {
        id: true,
        username: true,
        displayName: true,
        email: true,
        isActive: true,
        mustChangePassword: true,
        role: {
          select: {
            id: true,
            key: true,
            permissions: { select: { action: true } },
          },
        },
        customRole: {
          select: {
            id: true,
            name: true,
            isActive: true,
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
        },
        department: {
          select: { id: true, name: true, isActive: true },
        },
        scopeGrants: {
          orderBy: { id: "asc" },
          select: {
            id: true,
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
      select: { id: true, key: true },
    }),
    db.customRole.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true, isActive: true },
    }),
    db.department.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true, isActive: true },
    }),
    db.entity.findMany({
      orderBy: { code: "asc" },
      select: {
        id: true,
        code: true,
        name: true,
        isActive: true,
      },
    }),
    db.project.findMany({
      orderBy: { code: "asc" },
      select: {
        id: true,
        entityId: true,
        code: true,
        name: true,
        isActive: true,
      },
    }),
    db.claimType.findMany({
      orderBy: { code: "asc" },
      select: { id: true, code: true, name: true, isActive: true },
    }),
  ]);

  return (
    <div className="space-y-10">
      <section className="space-y-4 rounded-lg border p-5">
        <h2 className="text-lg font-semibold">Create user</h2>
        <ActionForm
          action={createUserAction}
          className="grid gap-4 md:grid-cols-2"
          submitLabel="Create account"
          submitWrapperClassName="flex items-end"
        >
          <Field
            label="Username"
            name="username"
            pattern="[A-Za-z0-9._\-]{3,64}"
            required
            title="3–64 characters: letters, numbers, . _ -"
          />
          <Field label="Display name" name="displayName" required />
          <Field label="Email" name="email" type="email" />
          <Field
            label="Temporary password (12+ characters)"
            minLength={12}
            name="password"
            type="password"
            required
          />
          <label className="grid gap-1.5 text-sm">
            <span className="font-medium">Role</span>
            <select
              className="bg-background rounded-md border px-3 py-2"
              name="roleId"
              required
            >
              {roles.map((role) => (
                <option key={role.id} value={role.id}>
                  {SYSTEM_ROLE_LABELS[role.key]}
                </option>
              ))}
            </select>
          </label>
        </ActionForm>
      </section>

      <section className="space-y-4">
        <h2 className="text-lg font-semibold">Accounts</h2>
        <div className="space-y-4">
          {users.map((user) => {
            const effective = mergeEffectiveAccess({
              rolePermissions: user.role.permissions,
              personalScopeGrants: user.scopeGrants,
              customRole: user.customRole,
            });
            return (
              <article
                className="space-y-4 rounded-lg border p-5"
                key={user.id}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="font-semibold">{user.displayName}</h3>
                    <p className="text-muted-foreground text-sm">
                      {user.username}
                      {user.email ? ` · ${user.email}` : ""}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2 text-xs">
                    <span className="bg-muted rounded-full px-2.5 py-1">
                      {SYSTEM_ROLE_LABELS[user.role.key]}
                    </span>
                    <span className="bg-muted rounded-full px-2.5 py-1">
                      {user.isActive ? "Active" : "Inactive"}
                    </span>
                    {user.customRole ? (
                      <span className="bg-muted rounded-full px-2.5 py-1">
                        {user.customRole.name}
                        {user.customRole.isActive ? "" : " (inactive)"}
                      </span>
                    ) : null}
                    {user.department ? (
                      <span className="bg-muted rounded-full px-2.5 py-1">
                        {user.department.name}
                        {user.department.isActive ? "" : " (inactive)"}
                      </span>
                    ) : null}
                    {user.mustChangePassword ? (
                      <span className="bg-muted rounded-full px-2.5 py-1">
                        Password change required
                      </span>
                    ) : null}
                  </div>
                </div>

                <details className="bg-muted/40 rounded-md p-4">
                  <summary className="cursor-pointer text-sm font-medium">
                    Manage access{" "}
                    <span className="sr-only">for {user.displayName}</span>
                  </summary>
                  <ActionForm
                    action={updateUserAction}
                    className="mt-4 grid gap-4 md:grid-cols-2"
                    submitLabel="Save access"
                  >
                    <input name="userId" type="hidden" value={user.id} />
                    <label className="grid gap-1.5 text-sm">
                      <span className="font-medium">System role</span>
                      <select
                        className="bg-background rounded-md border px-3 py-2"
                        defaultValue={user.role.id}
                        name="roleId"
                      >
                        {roles.map((role) => (
                          <option key={role.id} value={role.id}>
                            {SYSTEM_ROLE_LABELS[role.key]}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="grid gap-1.5 text-sm">
                      <span className="font-medium">Custom role</span>
                      <select
                        className="bg-background rounded-md border px-3 py-2"
                        defaultValue={user.customRole?.id ?? ""}
                        name="customRoleId"
                      >
                        <option value="">No custom role</option>
                        {customRoles.map((customRole) => (
                          <option key={customRole.id} value={customRole.id}>
                            {customRole.name}
                            {customRole.isActive ? "" : " (inactive)"}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="grid gap-1.5 text-sm">
                      <span className="font-medium">Department</span>
                      <select
                        className="bg-background rounded-md border px-3 py-2"
                        defaultValue={user.department?.id ?? ""}
                        name="departmentId"
                      >
                        <option value="">No department</option>
                        {departments.map((department) => (
                          <option key={department.id} value={department.id}>
                            {department.name}
                            {department.isActive ? "" : " (inactive)"}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="flex items-center gap-2 pb-2 text-sm">
                      <input
                        defaultChecked={user.isActive}
                        name="isActive"
                        type="checkbox"
                      />
                      Active
                    </label>
                  </ActionForm>
                </details>

                <ActionForm
                  action={resetUserPasswordAction}
                  className="flex flex-wrap items-end gap-3"
                  submitLabel="Reset password"
                >
                  <input name="userId" type="hidden" value={user.id} />
                  <div className="min-w-56 flex-1">
                    <Field
                      label="New temporary password"
                      minLength={12}
                      name="password"
                      type="password"
                      required
                    />
                  </div>
                </ActionForm>

                <details className="bg-muted/40 rounded-md p-4">
                  <summary className="cursor-pointer text-sm font-medium">
                    Scope grants ({user.scopeGrants.length}){" "}
                    <span className="sr-only">for {user.displayName}</span>
                  </summary>
                  <div className="mt-4 space-y-4">
                    {user.scopeGrants.map((grant) => (
                      <div
                        className="flex flex-wrap items-center justify-between gap-3 border-b pb-3 text-sm"
                        key={grant.id}
                      >
                        <p>
                          <strong>{grant.effect}</strong>
                          {" · "}
                          {[
                            entities.find((item) => item.id === grant.entityId)
                              ?.code,
                            projects.find((item) => item.id === grant.projectId)
                              ?.code,
                            claimTypes.find(
                              (item) => item.id === grant.claimTypeId,
                            )?.code,
                          ]
                            .filter(Boolean)
                            .join(" / ") || "All scope"}
                          {" · "}
                          {grant.actions.join(", ")}
                        </p>
                        <ActionForm
                          action={deleteScopeGrantAction}
                          className="text-right"
                          submitLabel="Remove"
                          submitVariant="link"
                        >
                          <input
                            name="grantId"
                            type="hidden"
                            value={grant.id}
                          />
                        </ActionForm>
                      </div>
                    ))}
                    <ScopeGrantForm
                      action={createScopeGrantAction}
                      userId={user.id}
                      entities={entities.filter((entity) => entity.isActive)}
                      projects={projects.filter((project) => project.isActive)}
                      claimTypes={claimTypes.filter(
                        (claimType) => claimType.isActive,
                      )}
                    />
                  </div>
                </details>
                <AccessPreview
                  user={{
                    role: {
                      key: user.role.key,
                      permissions: effective.permissions,
                    },
                    scopeGrants: effective.scopeGrants,
                  }}
                  active={user.isActive}
                  projects={projects}
                  claimTypes={claimTypes}
                />
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
