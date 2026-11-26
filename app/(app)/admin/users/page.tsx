import { notFound } from "next/navigation";
import type { RoleKey } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { ACTIONS, can } from "@/lib/authz";
import {
  createScopeGrantAction,
  createUserAction,
  deleteScopeGrantAction,
  resetUserPasswordAction,
  updateRolePermissionsAction,
  updateUserAction,
} from "./actions";

export const instant = false;

const roleLabels: Record<RoleKey, string> = {
  SUPER_ADMIN: "Super Admin",
  HO_USER: "HO User",
  PROJECT_MANAGER: "Project Manager",
};

function Field({
  label,
  name,
  type = "text",
  required = false,
}: {
  label: string;
  name: string;
  type?: string;
  required?: boolean;
}) {
  return (
    <label className="grid gap-1.5 text-sm">
      <span className="font-medium">{label}</span>
      <input
        className="bg-background rounded-md border px-3 py-2"
        name={name}
        required={required}
        type={type}
      />
    </label>
  );
}

function SubmitButton({ children }: { children: React.ReactNode }) {
  return (
    <button
      className="bg-primary text-primary-foreground rounded-md px-3 py-2 text-sm font-medium"
      type="submit"
    >
      {children}
    </button>
  );
}

export default async function UsersPage() {
  const actor = await requireUser();
  if (!can(actor, "configure")) notFound();

  const [users, roles, entities, projects, claimTypes] = await Promise.all([
    db.user.findMany({
      orderBy: { username: "asc" },
      select: {
        id: true,
        username: true,
        displayName: true,
        email: true,
        isActive: true,
        mustChangePassword: true,
        role: { select: { id: true, key: true } },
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
      include: { permissions: { orderBy: { action: "asc" } } },
    }),
    db.entity.findMany({
      orderBy: { code: "asc" },
      select: { id: true, code: true, name: true, isActive: true },
    }),
    db.project.findMany({
      orderBy: { code: "asc" },
      select: { id: true, code: true, name: true, isActive: true },
    }),
    db.claimType.findMany({
      orderBy: { code: "asc" },
      select: { id: true, code: true, name: true, isActive: true },
    }),
  ]);

  return (
    <div className="space-y-10">
      <header className="space-y-2">
        <p className="text-muted-foreground text-sm font-medium">
          Administration
        </p>
        <h1 className="text-3xl font-semibold tracking-tight">User access</h1>
        <p className="text-muted-foreground max-w-3xl text-sm leading-6">
          Create accounts, assign roles, and configure action permissions and
          scope grants. Temporary passwords must be changed on first sign-in.
        </p>
      </header>

      <section className="space-y-4 rounded-lg border p-5">
        <h2 className="text-lg font-semibold">Create user</h2>
        <form action={createUserAction} className="grid gap-4 md:grid-cols-2">
          <Field label="Username" name="username" required />
          <Field label="Display name" name="displayName" required />
          <Field label="Email" name="email" type="email" />
          <Field
            label="Temporary password (12+ characters)"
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
                  {roleLabels[role.key]}
                </option>
              ))}
            </select>
          </label>
          <div className="flex items-end">
            <SubmitButton>Create account</SubmitButton>
          </div>
        </form>
      </section>

      <section className="space-y-4">
        <h2 className="text-lg font-semibold">Accounts</h2>
        <div className="space-y-4">
          {users.map((user) => (
            <article className="space-y-4 rounded-lg border p-5" key={user.id}>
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
                    {roleLabels[user.role.key]}
                  </span>
                  <span className="bg-muted rounded-full px-2.5 py-1">
                    {user.isActive ? "Active" : "Inactive"}
                  </span>
                  {user.mustChangePassword ? (
                    <span className="bg-muted rounded-full px-2.5 py-1">
                      Password change required
                    </span>
                  ) : null}
                </div>
              </div>

              <div className="grid gap-4 lg:grid-cols-2">
                <form
                  action={updateUserAction}
                  className="flex flex-wrap items-end gap-3"
                >
                  <input name="userId" type="hidden" value={user.id} />
                  <label className="grid gap-1.5 text-sm">
                    <span className="font-medium">Role</span>
                    <select
                      className="bg-background rounded-md border px-3 py-2"
                      name="roleId"
                      defaultValue={user.role.id}
                    >
                      {roles.map((role) => (
                        <option key={role.id} value={role.id}>
                          {roleLabels[role.key]}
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
                  <SubmitButton>Save account</SubmitButton>
                </form>

                <form
                  action={resetUserPasswordAction}
                  className="flex flex-wrap items-end gap-3"
                >
                  <input name="userId" type="hidden" value={user.id} />
                  <div className="min-w-56 flex-1">
                    <Field
                      label="New temporary password"
                      name="password"
                      type="password"
                      required
                    />
                  </div>
                  <SubmitButton>Reset password</SubmitButton>
                </form>
              </div>

              <details className="bg-muted/40 rounded-md p-4">
                <summary className="cursor-pointer text-sm font-medium">
                  Scope grants ({user.scopeGrants.length})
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
                      <form action={deleteScopeGrantAction}>
                        <input name="grantId" type="hidden" value={grant.id} />
                        <button
                          className="text-destructive text-sm underline"
                          type="submit"
                        >
                          Remove
                        </button>
                      </form>
                    </div>
                  ))}
                  <form action={createScopeGrantAction} className="space-y-4">
                    <input name="userId" type="hidden" value={user.id} />
                    <div className="grid gap-3 md:grid-cols-4">
                      <label className="grid gap-1.5 text-sm">
                        <span className="font-medium">Effect</span>
                        <select
                          className="bg-background rounded-md border px-3 py-2"
                          name="effect"
                        >
                          <option value="ALLOW">Allow</option>
                          <option value="DENY">Deny</option>
                        </select>
                      </label>
                      <label className="grid gap-1.5 text-sm">
                        <span className="font-medium">Entity (optional)</span>
                        <select
                          className="bg-background rounded-md border px-3 py-2"
                          name="entityId"
                          defaultValue=""
                        >
                          <option value="">All entities</option>
                          {entities
                            .filter((entity) => entity.isActive)
                            .map((entity) => (
                              <option key={entity.id} value={entity.id}>
                                {entity.code} — {entity.name}
                              </option>
                            ))}
                        </select>
                      </label>
                      <label className="grid gap-1.5 text-sm">
                        <span className="font-medium">Project (optional)</span>
                        <select
                          className="bg-background rounded-md border px-3 py-2"
                          name="projectId"
                          defaultValue=""
                        >
                          <option value="">All projects</option>
                          {projects
                            .filter((project) => project.isActive)
                            .map((project) => (
                              <option key={project.id} value={project.id}>
                                {project.code} — {project.name}
                              </option>
                            ))}
                        </select>
                      </label>
                      <label className="grid gap-1.5 text-sm">
                        <span className="font-medium">
                          Claim type (optional)
                        </span>
                        <select
                          className="bg-background rounded-md border px-3 py-2"
                          name="claimTypeId"
                          defaultValue=""
                        >
                          <option value="">All claim types</option>
                          {claimTypes
                            .filter((claimType) => claimType.isActive)
                            .map((claimType) => (
                              <option key={claimType.id} value={claimType.id}>
                                {claimType.code} — {claimType.name}
                              </option>
                            ))}
                        </select>
                      </label>
                    </div>
                    <fieldset className="grid gap-2">
                      <legend className="mb-1 text-sm font-medium">
                        Actions
                      </legend>
                      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                        {ACTIONS.map((action) => (
                          <label
                            className="flex items-center gap-2 text-sm"
                            key={action}
                          >
                            <input
                              name="actions"
                              type="checkbox"
                              value={action}
                            />
                            {action}
                          </label>
                        ))}
                      </div>
                    </fieldset>
                    <SubmitButton>Add scope grant</SubmitButton>
                  </form>
                </div>
              </details>
            </article>
          ))}
        </div>
      </section>

      <section className="space-y-4">
        <div>
          <h2 className="text-lg font-semibold">Role permissions</h2>
          <p className="text-muted-foreground mt-1 text-sm">
            A scope grant can add permissions; matching deny grants take
            precedence.
          </p>
        </div>
        <div className="grid gap-4 lg:grid-cols-3">
          {roles.map((role) => {
            const enabled = new Set(
              role.permissions.map(({ action }) => action),
            );
            return (
              <form
                action={updateRolePermissionsAction}
                className="space-y-4 rounded-lg border p-5"
                key={role.id}
              >
                <input name="roleId" type="hidden" value={role.id} />
                <h3 className="font-semibold">{roleLabels[role.key]}</h3>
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
                <SubmitButton>Save permissions</SubmitButton>
              </form>
            );
          })}
        </div>
      </section>
    </div>
  );
}
