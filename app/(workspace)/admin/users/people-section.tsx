import Link from "next/link";
import { mergeEffectiveAccess } from "@/lib/authz";
import { SYSTEM_ROLE_LABELS, type AdminSearchParams } from "@/lib/admin-access";
import {
  adminEmptyState,
  adminPeopleHref,
  filterAdminPeople,
  parseAdminPeopleFilters,
  projectScopeSummary,
  summarizeAdminPeople,
  type AdminAuthSourceFilter,
  type AdminRoleFilter,
  type AdminStatusFilter,
  type ProjectScopeSummary,
} from "@/lib/admin-users";
import { plainActionLabel } from "@/lib/workflow-usability";
import { AccessPreview } from "./access-preview";
import {
  addEntraUserAction,
  convertUserToEntraAction,
  convertUserToLocalAction,
  createScopeGrantAction,
  createUserAction,
  deleteScopeGrantAction,
  relinkEntraUserAction,
  resetUserPasswordAction,
  updateUserAction,
} from "./actions";
import { ActionForm, ProjectAssignmentPicker, ScopeGrantForm } from "./forms";

const focusClasses =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700";

const cardClasses = "rounded-xl border border-slate-200 bg-white shadow-sm";

const summaryDateFormatter = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium",
  timeZone: "Asia/Kolkata",
});

const ROLE_FILTER_OPTIONS: { value: AdminRoleFilter; label: string }[] = [
  { value: "all", label: "All roles" },
  { value: "SUPER_ADMIN", label: "Super Admin" },
  { value: "HO_USER", label: "HO user" },
  { value: "PROJECT_MANAGER", label: "Project Manager" },
];

const STATUS_FILTER_OPTIONS: { value: AdminStatusFilter; label: string }[] = [
  { value: "all", label: "All accounts" },
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
];

const AUTH_SOURCE_FILTER_OPTIONS: {
  value: AdminAuthSourceFilter;
  label: string;
}[] = [
  { value: "all", label: "All sign-in types" },
  { value: "ENTRA", label: "Microsoft Entra" },
  { value: "LOCAL", label: "Local exception" },
];

function Field({
  idPrefix = "person",
  label,
  name,
  type = "text",
  required = false,
  minLength,
  autoComplete,
  pattern,
  title,
}: {
  idPrefix?: string;
  label: string;
  name: string;
  type?: string;
  required?: boolean;
  minLength?: number;
  autoComplete?: string;
  pattern?: string;
  title?: string;
}) {
  const id = `${idPrefix}-${name}`;
  return (
    <label className="grid gap-1.5 text-sm" htmlFor={id}>
      <span className="font-medium text-slate-800">{label}</span>
      <input
        autoComplete={autoComplete}
        className="bg-background rounded-md border border-slate-300 px-3 py-2 text-slate-950"
        id={id}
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

function CreateAccessFields({
  customRoles,
  departments,
  idPrefix,
  projects,
}: {
  customRoles: { id: string; name: string; isActive: boolean }[];
  departments: { id: string; name: string; isActive: boolean }[];
  idPrefix: string;
  projects: { id: string; code: string; name: string; isActive: boolean }[];
}) {
  const activeCustomRoles = customRoles.filter((role) => role.isActive);
  const activeDepartments = departments.filter(
    (department) => department.isActive,
  );
  const activeProjects = projects.filter((project) => project.isActive);

  return (
    <>
      <p className="text-sm text-slate-600 md:col-span-full">
        Role responsibilities come from the selected system role and optional
        custom role. Project assignments give this person access to the selected
        projects; they do not add permissions.
      </p>
      <label
        className="grid gap-1.5 text-sm"
        htmlFor={`${idPrefix}-custom-role`}
      >
        <span className="font-medium text-slate-800">
          Custom role (optional)
        </span>
        <select
          className="bg-background rounded-md border border-slate-300 px-3 py-2 text-slate-950"
          id={`${idPrefix}-custom-role`}
          name="customRoleId"
        >
          <option value="">No custom role</option>
          {activeCustomRoles.map((customRole) => (
            <option key={customRole.id} value={customRole.id}>
              {customRole.name}
            </option>
          ))}
        </select>
      </label>
      <label
        className="grid gap-1.5 text-sm"
        htmlFor={`${idPrefix}-department`}
      >
        <span className="font-medium text-slate-800">
          Department (optional)
        </span>
        <select
          className="bg-background rounded-md border border-slate-300 px-3 py-2 text-slate-950"
          id={`${idPrefix}-department`}
          name="departmentId"
        >
          <option value="">No department</option>
          {activeDepartments.map((department) => (
            <option key={department.id} value={department.id}>
              {department.name}
            </option>
          ))}
        </select>
      </label>
      <fieldset className="grid gap-2 md:col-span-full">
        <legend className="text-sm font-medium text-slate-800">
          Project assignments
        </legend>
        <p className="text-xs text-slate-600">
          Select one or more active projects. Each selection is saved as a
          personal project allow grant that scopes the selected role&apos;s
          permissions.
        </p>
        {activeProjects.length === 0 ? (
          <p className="rounded-md border border-dashed border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-600">
            No active projects are available. The account will have no project
            access until an active project is assigned.
          </p>
        ) : (
          <ProjectAssignmentPicker
            idPrefix={idPrefix}
            projects={activeProjects}
          />
        )}
      </fieldset>
    </>
  );
}

function StatusBadge({ active }: { active: boolean }) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold whitespace-nowrap ring-1 ring-inset ${
        active
          ? "bg-emerald-50 text-emerald-800 ring-emerald-200"
          : "bg-rose-50 text-rose-800 ring-rose-200"
      }`}
    >
      {active ? "Active" : "Inactive"}
    </span>
  );
}

function AuthSourceBadge({ source }: { source: "LOCAL" | "ENTRA" }) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold whitespace-nowrap ring-1 ring-inset ${
        source === "ENTRA"
          ? "bg-sky-50 text-sky-800 ring-sky-200"
          : "bg-amber-50 text-amber-900 ring-amber-200"
      }`}
    >
      {source === "ENTRA" ? "Microsoft Entra" : "Local exception"}
    </span>
  );
}

function RoleBadge({ roleKey }: { roleKey: keyof typeof SYSTEM_ROLE_LABELS }) {
  return (
    <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold whitespace-nowrap text-slate-700 ring-1 ring-slate-200 ring-inset">
      {SYSTEM_ROLE_LABELS[roleKey]}
    </span>
  );
}

function SignInStatus({
  compact = false,
  mustChangePassword,
  passwordChangedAt,
}: {
  compact?: boolean;
  mustChangePassword: boolean;
  passwordChangedAt: Date | null;
}) {
  if (mustChangePassword) {
    return (
      <div>
        <span className="inline-flex items-center rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold whitespace-nowrap text-amber-900 ring-1 ring-amber-200 ring-inset">
          {compact ? "Pending" : "First sign-in pending"}
        </span>
        {compact ? null : (
          <span className="mt-1 block text-xs text-slate-600">
            Temporary password must be changed
          </span>
        )}
      </div>
    );
  }

  return (
    <div>
      <span className="text-sm font-medium whitespace-nowrap text-slate-800">
        {compact
          ? passwordChangedAt
            ? "Changed"
            : "Set"
          : passwordChangedAt
            ? "Password changed"
            : "Password set"}
      </span>
      {passwordChangedAt ? (
        <span className="mt-0.5 block text-xs text-slate-600">
          {summaryDateFormatter.format(passwordChangedAt)}
        </span>
      ) : null}
    </div>
  );
}

function ProjectScope({
  compact = false,
  summary,
}: {
  compact?: boolean;
  summary: ProjectScopeSummary;
}) {
  if (summary.kind === "all") {
    return (
      <div>
        <p className="text-sm font-semibold whitespace-nowrap text-slate-900">
          All projects
        </p>
        {compact ? null : (
          <p className="mt-0.5 text-xs text-slate-600">
            Every entity and project
          </p>
        )}
      </div>
    );
  }

  if (summary.kind === "none") {
    return (
      <div>
        <p className="text-sm font-semibold text-slate-900">
          No projects assigned
        </p>
        {compact ? null : (
          <p className="mt-0.5 text-xs text-slate-600">
            Add a project scope grant below
          </p>
        )}
      </div>
    );
  }

  return (
    <div>
      <p className="text-sm font-semibold whitespace-nowrap text-slate-900">
        {summary.count} project{summary.count === 1 ? "" : "s"}
      </p>
      <ul className="mt-1 flex flex-wrap gap-1.5">
        {summary.codes.slice(0, 3).map((code) => (
          <li
            className="bg-brand-soft text-brand-strong rounded-md px-1.5 py-0.5 text-xs font-medium"
            key={code}
          >
            {code}
          </li>
        ))}
        {summary.codes.length > 3 ? (
          <li className="rounded-md bg-slate-100 px-1.5 py-0.5 text-xs font-medium text-slate-600">
            +{summary.codes.length - 3} more
          </li>
        ) : null}
      </ul>
    </div>
  );
}

function SummaryCard({
  active,
  count,
  href,
  label,
}: {
  active: boolean;
  count: number;
  href: string;
  label: string;
}) {
  return (
    <Link
      aria-current={active ? "true" : undefined}
      className={`${cardClasses} ${focusClasses} block p-4 transition hover:border-teal-300 hover:shadow ${
        active ? "border-teal-700 ring-1 ring-teal-700" : ""
      }`}
      href={href}
    >
      <span className="text-2xl font-semibold tracking-tight text-slate-950">
        {count}
      </span>
      <span className="mt-1 block text-sm font-medium text-slate-600">
        {label}
      </span>
    </Link>
  );
}

function EmptyState({
  hasAnyPeople,
  clearHref,
}: {
  hasAnyPeople: boolean;
  clearHref: string;
}) {
  const state = adminEmptyState(hasAnyPeople);

  return (
    <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/60 px-5 py-10 text-center">
      <h3 className="text-base font-semibold text-slate-900">{state.title}</h3>
      <p className="mx-auto mt-2 max-w-lg text-sm text-slate-600">
        {state.body}
      </p>
      <Link
        className={`mt-4 inline-flex h-10 items-center rounded-lg border border-slate-300 bg-white px-4 text-sm font-medium text-slate-700 shadow-sm transition hover:bg-slate-50 ${focusClasses}`}
        href={clearHref}
      >
        {state.action}
      </Link>
    </div>
  );
}

export async function PeopleSection({
  searchParams,
}: {
  searchParams: AdminSearchParams;
}): Promise<React.JSX.Element> {
  const { db } = await import("@/lib/db");
  const filters = parseAdminPeopleFilters(searchParams);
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
        authSource: true,
        isActive: true,
        mustChangePassword: true,
        passwordChangedAt: true,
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

  const directory = users.map((user) => {
    const effective = mergeEffectiveAccess({
      rolePermissions: user.role.permissions,
      personalScopeGrants: user.scopeGrants,
      customRole: user.customRole,
    });
    return {
      ...user,
      roleKey: user.role.key,
      effective,
      scope: projectScopeSummary({
        roleKey: user.role.key,
        grants: effective.scopeGrants,
        projects,
      }),
    };
  });
  const visible = filterAdminPeople(directory, filters);
  const summary = summarizeAdminPeople(directory);
  const selected = filters.person
    ? directory.find((user) => user.username === filters.person)
    : undefined;
  const clearFiltersHref = adminPeopleHref({});

  return (
    <div className="space-y-8">
      <section
        aria-labelledby="create-user-heading"
        className={`${cardClasses} scroll-mt-6 p-5`}
        id="create-user"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2
              className="text-lg font-semibold text-slate-950"
              id="create-user-heading"
            >
              Add a local exception (break-glass)
            </h2>
            <p className="mt-1 max-w-2xl text-sm text-slate-600">
              Microsoft Entra is the default sign-in. Create a local account
              only for an approved exception; record the approval below. The
              person must replace the temporary password at first sign-in.
            </p>
          </div>
          <Link
            className={`text-sm font-medium text-teal-800 underline ${focusClasses}`}
            href="#people-directory"
          >
            Find a person
          </Link>
        </div>
        <ActionForm
          action={createUserAction}
          className="mt-4 grid gap-4 md:grid-cols-2"
          submitLabel="Create user"
          submitWrapperClassName="flex items-end"
        >
          <Field
            idPrefix="create-user"
            label="Username"
            name="username"
            pattern="[A-Za-z0-9._\-]{3,64}"
            required
            title="3–64 characters: letters, numbers, . _ -"
          />
          <Field
            idPrefix="create-user"
            label="Display name"
            name="displayName"
            required
          />
          <Field
            autoComplete="email"
            idPrefix="create-user"
            label="Email (optional)"
            name="email"
            type="email"
          />
          <Field
            autoComplete="new-password"
            idPrefix="create-user"
            label="Temporary password (12+ characters)"
            minLength={12}
            name="password"
            type="password"
            required
          />
          <Field
            idPrefix="create-user"
            label="Local exception justification"
            name="exceptionJustification"
            required
          />
          <label className="grid gap-1.5 text-sm" htmlFor="create-user-role">
            <span className="font-medium text-slate-800">Starting role</span>
            <select
              className="bg-background rounded-md border border-slate-300 px-3 py-2 text-slate-950"
              defaultValue=""
              id="create-user-role"
              name="roleId"
              required
            >
              <option disabled value="">
                Select a system role
              </option>
              {roles.map((role) => (
                <option key={role.id} value={role.id}>
                  {SYSTEM_ROLE_LABELS[role.key]}
                </option>
              ))}
            </select>
          </label>
          <CreateAccessFields
            customRoles={customRoles}
            departments={departments}
            idPrefix="create-user"
            projects={projects}
          />
        </ActionForm>
      </section>

      <section
        aria-labelledby="add-entra-user-heading"
        className={`${cardClasses} scroll-mt-6 p-5`}
        id="add-entra-user"
      >
        <div>
          <h2
            className="text-lg font-semibold text-slate-950"
            id="add-entra-user-heading"
          >
            Add a Microsoft Entra user
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-slate-600">
            The default account type. The person signs in only with Microsoft;
            the app links the exact Entra identity by tenant object ID (oid) and
            keeps roles and permissions in this database. Entra groups and app
            roles are not read.
          </p>
        </div>
        <ActionForm
          action={addEntraUserAction}
          className="mt-4 grid gap-4 md:grid-cols-2"
          submitLabel="Add Entra user"
          submitWrapperClassName="flex items-end"
        >
          <Field
            idPrefix="add-entra"
            label="Username"
            name="username"
            pattern="[A-Za-z0-9._\-]{3,64}"
            required
            title="3–64 characters: letters, numbers, . _ -"
          />
          <Field
            idPrefix="add-entra"
            label="Display name"
            name="displayName"
            required
          />
          <Field
            autoComplete="email"
            idPrefix="add-entra"
            label="Contact email (optional)"
            name="email"
            type="email"
          />
          <Field
            idPrefix="add-entra"
            label="Microsoft Entra object ID (oid)"
            name="oid"
            pattern="[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"
            required
            title="The GUID from the user's Entra object ID"
          />
          <label className="grid gap-1.5 text-sm" htmlFor="add-entra-role">
            <span className="font-medium text-slate-800">Starting role</span>
            <select
              className="bg-background rounded-md border border-slate-300 px-3 py-2 text-slate-950"
              defaultValue=""
              id="add-entra-role"
              name="roleId"
              required
            >
              <option disabled value="">
                Select a system role
              </option>
              {roles.map((role) => (
                <option key={role.id} value={role.id}>
                  {SYSTEM_ROLE_LABELS[role.key]}
                </option>
              ))}
            </select>
          </label>
          <CreateAccessFields
            customRoles={customRoles}
            departments={departments}
            idPrefix="add-entra"
            projects={projects}
          />
        </ActionForm>
      </section>

      <section
        aria-labelledby="people-heading"
        className="scroll-mt-6 space-y-4"
        id="people-directory"
      >
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2
              className="text-lg font-semibold text-slate-950"
              id="people-heading"
            >
              People
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Find an account, check its role and project access, then open it
              to make changes.
            </p>
          </div>
          <p aria-live="polite" className="text-sm text-slate-600">
            Showing {visible.length} of {summary.total} people
          </p>
        </div>

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <SummaryCard
            active={
              filters.role === "all" &&
              filters.q === "" &&
              filters.status === "all" &&
              filters.authSource === "all"
            }
            count={summary.total}
            href={adminPeopleHref({ role: "all" })}
            label="Total people"
          />
          <SummaryCard
            active={filters.role === "SUPER_ADMIN"}
            count={summary.byRole.SUPER_ADMIN}
            href={adminPeopleHref({ role: "SUPER_ADMIN" })}
            label="Super Admins"
          />
          <SummaryCard
            active={filters.role === "HO_USER"}
            count={summary.byRole.HO_USER}
            href={adminPeopleHref({ role: "HO_USER" })}
            label="HO users"
          />
          <SummaryCard
            active={filters.role === "PROJECT_MANAGER"}
            count={summary.byRole.PROJECT_MANAGER}
            href={adminPeopleHref({ role: "PROJECT_MANAGER" })}
            label="Project managers"
          />
        </div>

        <form
          action="/admin/users"
          aria-label="Search and filter people"
          className={`${cardClasses} grid gap-4 p-4 xl:grid-cols-[minmax(0,2fr)_minmax(9rem,1fr)_minmax(9rem,1fr)_minmax(10rem,1fr)_auto]`}
          method="get"
          role="search"
        >
          <label
            className="grid min-w-0 gap-1.5 text-sm"
            htmlFor="people-search"
          >
            <span className="font-medium text-slate-800">Search people</span>
            <input
              className="bg-background rounded-md border border-slate-300 px-3 py-2 text-slate-950"
              defaultValue={filters.q}
              id="people-search"
              name="q"
              placeholder="Name, email or username"
              type="search"
            />
          </label>
          <label className="grid min-w-0 gap-1.5 text-sm" htmlFor="people-role">
            <span className="font-medium text-slate-800">Role</span>
            <select
              className="bg-background rounded-md border border-slate-300 px-3 py-2 text-slate-950"
              defaultValue={filters.role}
              id="people-role"
              name="role"
            >
              {ROLE_FILTER_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <label
            className="grid min-w-0 gap-1.5 text-sm"
            htmlFor="people-status"
          >
            <span className="font-medium text-slate-800">Account status</span>
            <select
              className="bg-background rounded-md border border-slate-300 px-3 py-2 text-slate-950"
              defaultValue={filters.status}
              id="people-status"
              name="status"
            >
              {STATUS_FILTER_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <label
            className="grid min-w-0 gap-1.5 text-sm"
            htmlFor="people-auth-source"
          >
            <span className="font-medium text-slate-800">Sign-in type</span>
            <select
              className="bg-background rounded-md border border-slate-300 px-3 py-2 text-slate-950"
              defaultValue={filters.authSource}
              id="people-auth-source"
              name="authSource"
            >
              {AUTH_SOURCE_FILTER_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <div className="flex flex-wrap items-end gap-3">
            <button
              className={`inline-flex h-10 items-center rounded-lg bg-teal-700 px-4 text-sm font-semibold text-white shadow-sm transition hover:bg-teal-800 ${focusClasses}`}
              type="submit"
            >
              Apply filters
            </button>
            <Link
              className={`inline-flex h-10 items-center text-sm font-medium text-teal-800 underline ${focusClasses}`}
              href={clearFiltersHref}
            >
              Clear filters
            </Link>
          </div>
        </form>

        {visible.length === 0 ? (
          <EmptyState
            clearHref={
              directory.length === 0 ? "#create-user" : clearFiltersHref
            }
            hasAnyPeople={directory.length > 0}
          />
        ) : (
          <>
            <div className={`hidden overflow-hidden xl:block ${cardClasses}`}>
              <div className="overflow-x-auto">
                <table
                  aria-label="People and their access"
                  className="w-full table-fixed text-left text-sm"
                >
                  <caption className="sr-only">
                    People, sign-in status, role, project access and account
                    actions
                  </caption>
                  <colgroup>
                    <col className="w-[15%]" />
                    <col className="w-[21%]" />
                    <col className="w-[15%]" />
                    <col className="w-[15%]" />
                    <col className="w-[11%]" />
                    <col className="w-[12%]" />
                    <col className="w-[11%]" />
                  </colgroup>
                  <thead className="bg-slate-50 text-xs font-semibold tracking-wide text-slate-600">
                    <tr className="border-b border-slate-200">
                      <th className="px-3 py-3" scope="col">
                        Person
                      </th>
                      <th className="px-3 py-3" scope="col">
                        Email and login
                      </th>
                      <th className="px-3 py-3 whitespace-nowrap" scope="col">
                        Role
                      </th>
                      <th className="px-3 py-3 whitespace-nowrap" scope="col">
                        Project scope
                      </th>
                      <th className="px-3 py-3 whitespace-nowrap" scope="col">
                        Account status
                      </th>
                      <th className="px-3 py-3 whitespace-nowrap" scope="col">
                        First sign-in
                      </th>
                      <th className="px-3 py-3" scope="col">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visible.map((user) => (
                      <tr className="align-top" key={user.id}>
                        <td className="px-3 py-4">
                          <p className="font-semibold break-words text-slate-950">
                            {user.displayName}
                          </p>
                          {user.department ? (
                            <p className="mt-0.5 text-xs text-slate-600">
                              {user.department.name}
                              {user.department.isActive ? "" : " (inactive)"}
                            </p>
                          ) : null}
                        </td>
                        <td className="px-3 py-4">
                          <p className="break-words text-slate-800">
                            {user.email ?? "No email on file"}
                          </p>
                          <p className="mt-0.5 font-mono text-xs break-all text-slate-500">
                            @{user.username}
                          </p>
                          <div className="mt-1.5">
                            <AuthSourceBadge source={user.authSource} />
                          </div>
                        </td>
                        <td className="px-3 py-4">
                          <RoleBadge roleKey={user.roleKey} />
                          {user.customRole ? (
                            <p className="mt-1 text-xs break-words text-slate-600">
                              Custom role: {user.customRole.name}
                              {user.customRole.isActive ? "" : " (inactive)"}
                            </p>
                          ) : null}
                        </td>
                        <td className="px-3 py-4">
                          <ProjectScope compact summary={user.scope} />
                        </td>
                        <td className="px-3 py-4">
                          <StatusBadge active={user.isActive} />
                        </td>
                        <td className="px-3 py-4">
                          <SignInStatus
                            compact
                            mustChangePassword={user.mustChangePassword}
                            passwordChangedAt={user.passwordChangedAt}
                          />
                        </td>
                        <td className="px-3 py-4">
                          <Link
                            className={`inline-flex h-9 items-center rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-700 shadow-sm transition hover:bg-slate-50 ${focusClasses}`}
                            href={adminPeopleHref({
                              ...filters,
                              person: user.username,
                            })}
                          >
                            Manage
                            <span className="sr-only">
                              {" "}
                              access for {user.displayName}
                            </span>
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="space-y-3 xl:hidden">
              {visible.map((user) => (
                <article className={`${cardClasses} p-4`} key={user.id}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="font-semibold text-slate-950">
                        {user.displayName}
                      </h3>
                      <p className="text-sm text-slate-700">
                        {user.email ?? "No email on file"}
                      </p>
                      <p className="font-mono text-xs text-slate-500">
                        @{user.username}
                      </p>
                      <div className="mt-1.5">
                        <AuthSourceBadge source={user.authSource} />
                      </div>
                    </div>
                    <StatusBadge active={user.isActive} />
                  </div>

                  <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
                    <div>
                      <dt className="text-xs font-medium text-slate-500">
                        Role
                      </dt>
                      <dd className="mt-1">
                        <RoleBadge roleKey={user.roleKey} />
                        {user.customRole ? (
                          <span className="mt-1 block text-xs text-slate-600">
                            Custom role: {user.customRole.name}
                            {user.customRole.isActive ? "" : " (inactive)"}
                          </span>
                        ) : null}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs font-medium text-slate-500">
                        Project scope
                      </dt>
                      <dd className="mt-1">
                        <ProjectScope summary={user.scope} />
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs font-medium text-slate-500">
                        Account status
                      </dt>
                      <dd className="mt-1 font-medium text-slate-800">
                        {user.isActive ? "Active" : "Inactive"}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs font-medium text-slate-500">
                        First sign-in
                      </dt>
                      <dd className="mt-1">
                        <SignInStatus
                          mustChangePassword={user.mustChangePassword}
                          passwordChangedAt={user.passwordChangedAt}
                        />
                      </dd>
                    </div>
                  </dl>

                  <Link
                    className={`mt-4 inline-flex h-10 items-center rounded-lg bg-teal-700 px-4 text-sm font-semibold text-white shadow-sm transition hover:bg-teal-800 ${focusClasses}`}
                    href={adminPeopleHref({
                      ...filters,
                      person: user.username,
                    })}
                  >
                    Manage
                    <span className="sr-only">
                      {" "}
                      access for {user.displayName}
                    </span>
                  </Link>
                </article>
              ))}
            </div>
          </>
        )}
      </section>

      {filters.person && !selected ? (
        <p
          className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
          role="status"
        >
          That person could not be found. Choose someone from the list.
        </p>
      ) : null}

      {selected ? (
        <section
          aria-labelledby="manage-user-heading"
          className="scroll-mt-6 rounded-xl border border-teal-700/30 bg-white p-5 shadow-sm ring-1 ring-teal-700/10"
          id="manage-user"
          key={selected.id}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold tracking-wide text-teal-700 uppercase">
                Manage access
              </p>
              <h2
                autoFocus
                className="mt-1 text-xl font-semibold text-slate-950"
                id="manage-user-heading"
                tabIndex={-1}
              >
                {selected.displayName}
              </h2>
              <p className="mt-1 text-sm text-slate-600">
                @{selected.username} · {SYSTEM_ROLE_LABELS[selected.roleKey]}
                {selected.email ? ` · ${selected.email}` : ""}
              </p>
              <div className="mt-2">
                <AuthSourceBadge source={selected.authSource} />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <StatusBadge active={selected.isActive} />
              <Link
                className={`inline-flex h-9 items-center rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-700 shadow-sm transition hover:bg-slate-50 ${focusClasses}`}
                href={adminPeopleHref({ ...filters, person: null })}
              >
                Close
              </Link>
            </div>
          </div>

          <div className="mt-5 grid gap-6 2xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
            <div className="space-y-6">
              <section aria-labelledby="account-role-heading">
                <h3
                  className="font-semibold text-slate-950"
                  id="account-role-heading"
                >
                  Account and role
                </h3>
                <p className="mt-1 text-sm text-slate-600">
                  Change the account&apos;s system role, custom role, department
                  or active state.
                </p>
                <ActionForm
                  action={updateUserAction}
                  className="mt-3 grid gap-4 rounded-lg border border-slate-200 p-4 md:grid-cols-2"
                  submitAriaLabel={`Save access for ${selected.displayName}`}
                  submitLabel="Save access"
                >
                  <input name="userId" type="hidden" value={selected.id} />
                  <label
                    className="grid gap-1.5 text-sm"
                    htmlFor="manage-system-role"
                  >
                    <span className="font-medium text-slate-800">
                      System role
                    </span>
                    <select
                      className="bg-background rounded-md border border-slate-300 px-3 py-2 text-slate-950"
                      defaultValue={selected.role.id}
                      id="manage-system-role"
                      name="roleId"
                    >
                      {roles.map((role) => (
                        <option key={role.id} value={role.id}>
                          {SYSTEM_ROLE_LABELS[role.key]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label
                    className="grid gap-1.5 text-sm"
                    htmlFor="manage-custom-role"
                  >
                    <span className="font-medium text-slate-800">
                      Custom role
                    </span>
                    <select
                      className="bg-background rounded-md border border-slate-300 px-3 py-2 text-slate-950"
                      defaultValue={selected.customRole?.id ?? ""}
                      id="manage-custom-role"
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
                  <label
                    className="grid gap-1.5 text-sm"
                    htmlFor="manage-department"
                  >
                    <span className="font-medium text-slate-800">
                      Department
                    </span>
                    <select
                      className="bg-background rounded-md border border-slate-300 px-3 py-2 text-slate-950"
                      defaultValue={selected.department?.id ?? ""}
                      id="manage-department"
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
                  <label className="flex items-center gap-2 pb-2 text-sm text-slate-800">
                    <input
                      defaultChecked={selected.isActive}
                      name="isActive"
                      type="checkbox"
                    />
                    Active
                  </label>
                </ActionForm>
              </section>

              {selected.authSource === "LOCAL" ? (
                <section aria-labelledby="reset-password-heading">
                  <h3
                    className="font-semibold text-slate-950"
                    id="reset-password-heading"
                  >
                    Reset password
                  </h3>
                  <p className="mt-1 text-sm text-slate-600">
                    Local exception account. Set a new temporary password; the
                    person must change it at their next sign-in.
                  </p>
                  <ActionForm
                    action={resetUserPasswordAction}
                    className="mt-3 flex flex-wrap items-end gap-3 rounded-lg border border-slate-200 p-4"
                    submitAriaLabel={`Reset password for ${selected.displayName}`}
                    submitLabel="Reset password"
                  >
                    <input name="userId" type="hidden" value={selected.id} />
                    <div className="min-w-56 flex-1">
                      <Field
                        autoComplete="new-password"
                        idPrefix="reset-password"
                        label="New temporary password"
                        minLength={12}
                        name="password"
                        type="password"
                        required
                      />
                    </div>
                  </ActionForm>
                </section>
              ) : (
                <section aria-labelledby="sso-password-heading">
                  <h3
                    className="font-semibold text-slate-950"
                    id="sso-password-heading"
                  >
                    Microsoft Entra sign-in
                  </h3>
                  <p className="mt-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-950">
                    This account has no local password. Password reset and local
                    sign-in are unavailable; the person signs in with Microsoft.
                  </p>
                </section>
              )}

              <section aria-labelledby="identity-source-heading">
                <h3
                  className="font-semibold text-slate-950"
                  id="identity-source-heading"
                >
                  Identity source
                </h3>
                <p className="mt-1 text-sm text-slate-600">
                  {selected.authSource === "ENTRA"
                    ? "Relink the exact Microsoft object ID when the Entra account is recreated, or convert to an approved local exception."
                    : "Convert this approved local exception to Microsoft Entra sign-in."}
                </p>
                {selected.authSource === "ENTRA" ? (
                  <div className="mt-3 space-y-4">
                    <ActionForm
                      action={relinkEntraUserAction}
                      className="grid gap-3 rounded-lg border border-slate-200 p-4 md:grid-cols-2"
                      submitLabel="Update Entra oid"
                    >
                      <input name="userId" type="hidden" value={selected.id} />
                      <Field
                        idPrefix="relink-entra"
                        label="New Microsoft Entra object ID (oid)"
                        name="oid"
                        pattern="[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"
                        required
                        title="The GUID from the user's Entra object ID"
                      />
                      <Field
                        idPrefix="relink-entra"
                        label="Reason for the change"
                        name="justification"
                        required
                      />
                    </ActionForm>
                    <ActionForm
                      action={convertUserToLocalAction}
                      className="grid gap-3 rounded-lg border border-amber-200 bg-amber-50/40 p-4 md:grid-cols-2"
                      submitLabel="Convert to local exception"
                    >
                      <input name="userId" type="hidden" value={selected.id} />
                      <Field
                        autoComplete="new-password"
                        idPrefix="convert-local"
                        label="New local password (12+ characters)"
                        minLength={12}
                        name="password"
                        type="password"
                        required
                      />
                      <Field
                        autoComplete="new-password"
                        idPrefix="convert-local"
                        label="Confirm local password"
                        minLength={12}
                        name="confirmPassword"
                        type="password"
                        required
                      />
                      <Field
                        idPrefix="convert-local"
                        label="Exception approval / justification"
                        name="justification"
                        required
                      />
                    </ActionForm>
                  </div>
                ) : (
                  <ActionForm
                    action={convertUserToEntraAction}
                    className="mt-3 grid gap-3 rounded-lg border border-slate-200 p-4 md:grid-cols-2"
                    submitLabel="Convert to Microsoft Entra"
                  >
                    <input name="userId" type="hidden" value={selected.id} />
                    <Field
                      idPrefix="convert-entra"
                      label="Microsoft Entra object ID (oid)"
                      name="oid"
                      pattern="[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"
                      required
                      title="The GUID from the user's Entra object ID"
                    />
                    <Field
                      idPrefix="convert-entra"
                      label="Conversion justification"
                      name="justification"
                      required
                    />
                  </ActionForm>
                )}
              </section>
            </div>

            <div className="space-y-6">
              <section aria-labelledby="scope-grants-heading">
                <h3
                  className="font-semibold text-slate-950"
                  id="scope-grants-heading"
                >
                  Project and claim scope
                </h3>
                <details className="mt-3 rounded-lg border border-slate-200 p-4">
                  <summary className="cursor-pointer text-sm font-medium text-slate-800">
                    Scope grants ({selected.scopeGrants.length})
                  </summary>
                  <div className="mt-4 space-y-4">
                    {selected.scopeGrants.length === 0 ? (
                      <p className="text-sm text-slate-600">
                        No personal scope grants. The person&apos;s role still
                        needs a project scope to access claims.
                      </p>
                    ) : (
                      selected.scopeGrants.map((grant) => (
                        <div
                          className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3 text-sm"
                          key={grant.id}
                        >
                          <p className="text-slate-800">
                            <strong className="font-semibold">
                              {grant.effect === "ALLOW" ? "Allow" : "Deny"}
                            </strong>
                            {" · "}
                            {[
                              grant.entityId
                                ? entities.find(
                                    (item) => item.id === grant.entityId,
                                  )?.code
                                : "All entities",
                              grant.projectId
                                ? projects.find(
                                    (item) => item.id === grant.projectId,
                                  )?.code
                                : "All projects",
                              grant.claimTypeId
                                ? claimTypes.find(
                                    (item) => item.id === grant.claimTypeId,
                                  )?.code
                                : "All claim types",
                            ]
                              .filter(Boolean)
                              .join(" / ")}
                            <span className="mt-1 block text-xs text-slate-600">
                              Actions:{" "}
                              {grant.actions
                                .map((action) => plainActionLabel(action))
                                .join(", ")}
                            </span>
                          </p>
                          <ActionForm
                            action={deleteScopeGrantAction}
                            className="text-right"
                            submitAriaLabel={`Remove scope grant for ${selected.displayName}`}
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
                      ))
                    )}
                    <ScopeGrantForm
                      action={createScopeGrantAction}
                      userId={selected.id}
                      entities={entities.filter((entity) => entity.isActive)}
                      projects={projects.filter((project) => project.isActive)}
                      claimTypes={claimTypes.filter(
                        (claimType) => claimType.isActive,
                      )}
                    />
                  </div>
                </details>
              </section>

              <AccessPreview
                user={{
                  role: {
                    key: selected.role.key,
                    permissions: selected.effective.permissions,
                  },
                  scopeGrants: selected.effective.scopeGrants,
                }}
                active={selected.isActive}
                projects={projects}
                claimTypes={claimTypes}
              />
            </div>
          </div>
        </section>
      ) : null}
    </div>
  );
}
