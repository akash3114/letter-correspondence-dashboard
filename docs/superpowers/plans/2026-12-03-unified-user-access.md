# Unified User & Access Administration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the separate `/admin/users` and `/admin/roles` screens with one canonical `/admin/users` page whose URL-backed People and Roles & departments views manage system roles, one optional custom role, one optional department, active state, personal scope grants, and role/department definitions.

**Architecture:** `/admin/users` is a server page that awaits `searchParams`, parses `?tab=roles`, gates on `canManageUsers`, and renders one of two server sections. A pure `mergeEffectiveAccess` helper in `lib/authz.ts` becomes the single merge used by `getCurrentUser` and the access preview. `updateUserAction` saves system role, custom role, department, and Active in one transaction. `/admin/roles` becomes a permanent, query-preserving redirect.

**Tech Stack:** Next.js 16.4.6 App Router, React 19.3, TypeScript 5, Prisma 7.10.1, Vitest 5.1, Tailwind CSS 4.3.3.

**Spec:** `docs/superpowers/specs/2026-12-03-unified-user-access-design.md`

## Global Constraints

- No schema, migration, seed, generated-client, dependency, or lockfile change. `User.customRoleId` and `User.departmentId` already express the approved one-each cardinality.
- No commits. The user has not approved committing.
- Canonical route `/admin/users`; `?tab=roles` selects Roles & departments, absent/`people`/unknown selects People.
- `/admin/roles` uses `permanentRedirect`; preserve old query params except force `tab=roles`, drop empty values, and keep the `departments-heading` and `roles-heading` IDs. Do not auth-gate the redirect.
- One sidebar item, `Users & access` at `/admin/users`.
- One optional custom role and one optional department per user.
- Atomic access save: one `db.$transaction`; preserve the last-active-Super-Admin lock, session revocation on deactivation, both audit names `user.updated` and `user.context_updated`, and form values on validation failure.
- Gate the page and every access/role action with `canManageUsers(user)` (`SUPER_ADMIN` + `can("configure")`).
- Role permissions alone do not grant matter scope; a matching `ALLOW` grant is required and a matching `DENY` wins. Custom-role permissions/scopes apply only while active and never grant `configure`. Department is workflow targeting only.
- Pages use `searchParams: Promise<...>`; do not use `useSearchParams`.
- Verification: `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`; DB: `npm run test:db -- tests/auth.db.test.ts`.

## Review Focus

1. **Legacy URL with query and fragment** — `/admin/roles?legacy=1#roles-heading` must land on `/admin/users?legacy=1&tab=roles#roles-heading`, preserve repeated/other params, and scroll to a real heading. Unknown/removed fragments must not break. Pinned by Task 2 tests and Task 6 browser check 2.
2. **Inactive custom role or department** — the stored assignment must display as inactive and must not be cleared by saving an unrelated field; effective access and preview ignore it. Pinned by Task 1's inactive test, Task 4's UI, and Task 6 browser check 4.
3. **Actor without permission** — non-Super-Admin or Super Admin with a matching `configure` DENY gets 404 from the page and a rejected action before any write. Pinned by Task 3/Task 4 gate tests.
4. **Last active Super Admin plus concurrent changes** — demotion/deactivation fails in the locked transaction, writes nothing, and keeps form values. Pinned by Task 4's last-admin unit test, the existing DB test, and Task 6 browser check 5.
5. **Custom role `configure`/duplicates/DENY** — merge filters `configure`, dedupes permissions, appends custom grants, and deny wins in `can()` and preview. Pinned by Task 1 tests and Task 5's preview test.

## File Map

| Action | Path                                                                                         | Responsibility                                                                            |
| ------ | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Modify | `lib/authz.ts`                                                                               | `AccessGrant`, `EffectiveAccessInput`, `EffectiveAccess`, `mergeEffectiveAccess`.         |
| Modify | `lib/auth/index.ts`                                                                          | `getCurrentUser` calls the shared merge.                                                  |
| Create | `lib/admin-access.ts`                                                                        | Tab parsing, canonical links, legacy redirect, `AdminSearchParams`, `SYSTEM_ROLE_LABELS`. |
| Modify | `app/(workspace)/admin/roles/page.tsx`                                                       | Permanent redirect to `/admin/users?tab=roles`.                                           |
| Create | `app/(workspace)/admin/users/people-section.tsx`                                             | People view.                                                                              |
| Create | `app/(workspace)/admin/users/roles-section.tsx`                                              | Roles & departments view.                                                                 |
| Create | `app/(workspace)/admin/users/role-actions.ts`                                                | `saveDepartment`, `saveCustomRole`; no user-context action.                               |
| Modify | `app/(workspace)/admin/users/page.tsx`                                                       | Header, URL-backed tabs, section selection.                                               |
| Modify | `app/(workspace)/admin/users/actions.ts`                                                     | Extend `updateUserAction`; keep all existing exports.                                     |
| Modify | `app/(workspace)/admin/users/forms.tsx`                                                      | Scope-grant copy only; keep reset-on-success.                                             |
| Modify | `app/(workspace)/admin/users/access-preview.tsx`                                             | Scope/inactive/department copy.                                                           |
| Modify | `components/roles/role-forms.tsx`                                                            | Import from `role-actions.ts`; remove `UserContextForm`.                                  |
| Modify | `components/app-sidebar.tsx`                                                                 | Remove `/admin/roles` item.                                                               |
| Delete | `app/(workspace)/admin/roles/actions.ts`                                                     | Moved to `role-actions.ts`; delete `assignUserContext`.                                   |
| Create | `tests/admin-access.test.ts`                                                                 | Tab/link/redirect unit tests.                                                             |
| Create | `tests/admin-role-actions.test.ts`                                                           | Department/custom-role action tests.                                                      |
| Create | `tests/admin-user-access-actions.test.ts`                                                    | Atomic save, lock, sessions, references, gate.                                            |
| Create | `tests/admin-user-access-ui.test.ts`                                                         | One Manage access form; no generic User context.                                          |
| Modify | `tests/authz.test.ts`                                                                        | `mergeEffectiveAccess`.                                                                   |
| Modify | `tests/access-preview.test.ts`                                                               | Copy and custom-role deny.                                                                |
| Modify | `tests/route-navigation.test.ts`                                                             | Sidebar list, redirect source, tab shell.                                                 |
| Modify | `tests/terminology-and-layout.test.ts`                                                       | Docs point at `/admin/users?tab=roles`.                                                   |
| Modify | `tests/auth.db.test.ts`                                                                      | One real-DB atomic-save test.                                                             |
| Modify | `README.md`, `docs/user-guides.md`, `docs/workflow-and-audit.md`, `docs/operator-runbook.md` | Route references.                                                                         |

## Execution Protocol (subagent-driven)

One fresh implementer per task with this task, the spec, and Global Constraints. One fresh reviewer per task with the diff and spec; reviewers do not edit. Fix findings, re-run the task's commands, then start the next task. No commits. Task 6 ends with one fresh whole-branch reviewer.

---

### Task 1: Shared effective-access merge

**Files:** Modify `lib/authz.ts`, `lib/auth/index.ts`; Test `tests/authz.test.ts`.

**Interfaces:**

```ts
export type AccessGrant = {
  effect: "ALLOW" | "DENY";
  entityId: string | null;
  projectId: string | null;
  claimTypeId: string | null;
  actions: Action[];
};
export type EffectiveAccessInput = {
  rolePermissions: readonly { action: Action }[];
  personalScopeGrants: readonly AccessGrant[];
  customRole: {
    id: string;
    isActive: boolean;
    permissions: readonly { action: Action }[];
    scopeGrants: readonly AccessGrant[];
  } | null;
};
export type EffectiveAccess = {
  permissions: { action: Action }[];
  scopeGrants: AccessGrant[];
  customRoleId: string | null;
};
export function mergeEffectiveAccess(
  input: EffectiveAccessInput,
): EffectiveAccess;
```

**Steps:**

- [ ] Add these tests to `tests/authz.test.ts`; import `mergeEffectiveAccess` and `AccessGrant`:
  - `adds active custom-role permissions once and keeps system order` — system `[view, edit]` + custom `[view, approve]` yields `[view, edit, approve]`; `customRoleId` is the custom id.
  - `ignores an inactive custom role but keeps personal grants` — permissions stay system-only; `scopeGrants` equals the personal array; `customRoleId` is `null`.
  - `filters configure from custom-role permissions and grants` — custom `configure` never appears in permissions or grant actions.
  - `appends custom-role grants after personal grants and keeps denies effective` — personal grant is first; a custom DENY for the same project makes `can(..., "view", { projectId })` false.
- [ ] Run `npx vitest run --project unit tests/authz.test.ts -t "mergeEffectiveAccess"`. Expected: FAIL (not exported).
- [ ] Implement the types and helper in `lib/authz.ts`: inactive/absent custom role contributes nothing; filter custom `configure`; copy system permissions then append unseen custom actions; map custom grants filtering `configure`; return `[...personal, ...custom]` and `customRoleId`.
- [ ] Refactor `getCurrentUser` to call the helper; map `role.permissions` and `scopeGrants` from the result, `customRoleId` from the result, keep the department active check, and keep `systemPermissions: session.user.role.permissions` and `personalScopeGrants: session.user.scopeGrants` raw. Do not drop either field.
- [ ] Run the focused test, then `npm run typecheck`. Expected: PASS.

No commit.

---

### Task 2: URL helpers and the permanent legacy redirect

**Files:** Create `lib/admin-access.ts`; modify `app/(workspace)/admin/roles/page.tsx`; create `tests/admin-access.test.ts`; add one source test to `tests/route-navigation.test.ts`.

**Interfaces:**

```ts
export const ADMIN_TABS = ["people", "roles"] as const;
export type AdminTab = (typeof ADMIN_TABS)[number];
export type AdminSearchParams = Record<string, string | string[] | undefined>;
export const SYSTEM_ROLE_LABELS: Record<RoleKey, string>;
export function parseAdminTab(value: string | string[] | undefined): AdminTab;
export function adminUsersHref(tab: AdminTab): string;
export function legacyRolesRedirectHref(
  searchParams: AdminSearchParams,
): string;
```

`SYSTEM_ROLE_LABELS` must be `{ SUPER_ADMIN: "Super Admin", HO_USER: "HO User", PROJECT_MANAGER: "Project Manager" }`.

**Steps:**

- [ ] Add `tests/admin-access.test.ts`:
  - `defaults to People and accepts only the roles tab explicitly` — `undefined`, `"people"`, `"unknown"` → `"people"`; `"roles"` → `"roles"`; `["roles","people"]` → `"roles"`.
  - `builds canonical tab links` — People → `/admin/users`; Roles → `/admin/users?tab=roles`.
  - `redirects /admin/roles to the roles tab and preserves query params` — `{}` → `/admin/users?tab=roles`; `{ q:"legal", tab:"people", page:["1","2"] }` → `/admin/users?q=legal&page=1&page=2&tab=roles`; spaces encode as `+`; empty values are dropped.
  - `keeps the existing system role labels` — exact object above.
- [ ] Add to `tests/route-navigation.test.ts`: `permanently redirects /admin/roles to the roles tab` — source contains `permanentRedirect`, `legacyRolesRedirectHref`, `searchParams: Promise<AdminSearchParams>`, `export const instant = false`.
- [ ] Run the two focused tests. Expected: FAIL (module/page absent).
- [ ] Create `lib/admin-access.ts`: parse the first array value; only exact `"roles"` selects roles; skip `tab` and empty/falsy values in the redirect; append one `tab=roles`.
- [ ] Replace the roles page body with an `instant = false` async page that awaits `searchParams` and returns `permanentRedirect(legacyRolesRedirectHref(await searchParams))`.
- [ ] Re-run both tests and `npm run typecheck`. Expected: PASS.

No commit.

---

### Task 3: Unified page shell, sections, and role-action move

**Files:** Create `app/(workspace)/admin/users/people-section.tsx`, `app/(workspace)/admin/users/roles-section.tsx`, `app/(workspace)/admin/users/role-actions.ts`; modify `app/(workspace)/admin/users/page.tsx`, `components/roles/role-forms.tsx`, `components/app-sidebar.tsx`; delete `app/(workspace)/admin/roles/actions.ts`; create `tests/admin-role-actions.test.ts`, `tests/admin-user-access-ui.test.ts`; update `tests/route-navigation.test.ts`.

**Interfaces:**

```ts
export async function PeopleSection(): Promise<React.JSX.Element>;
export async function RolesSection(): Promise<React.JSX.Element>;
export type RoleFormState = {
  message?: string;
  errors?: Record<string, string>;
  values?: Record<string, string>;
};
export async function saveDepartment(
  previous: RoleFormState,
  formData: FormData,
): Promise<RoleFormState>;
export async function saveCustomRole(
  previous: RoleFormState,
  formData: FormData,
): Promise<RoleFormState>;
```

`updateRolePermissionsAction` stays in `actions.ts` with its existing `(FormState, FormData) => Promise<FormState>` signature and is imported by `roles-section.tsx`.

**Steps:**

- [ ] Add `tests/admin-role-actions.test.ts` using the `vi.hoisted` + `vi.mock` pattern from `tests/master-actions.test.ts`; keep the real `ACTIONS` via `importOriginal`:
  - `creates a department, audits it and revalidates the unified page` — create receives `{ name:"Legal", code:"LEGAL", isActive:true }`; audit action `config.department_saved`; `revalidatePath("/admin/users")`.
  - `saves a custom role with its permissions and revalidates the unified page` — custom-role create; `customRolePermission.createMany` receives `view`/`approve`; audit `config.custom_role_saved`; revalidation `/admin/users`.
  - `rejects a non-configurator before writing` — `canManageUsers` false rejects with "permission" and no transaction.
- [ ] Add `tests/admin-user-access-ui.test.ts`:
  - `moves custom roles and departments into the roles view without User context` — `roles-section.tsx` contains `departments-heading`, `roles-heading`, `system-roles-heading`; no "User context"; `role-forms.tsx` has no `UserContextForm`/`assignUserContext`.
  - `renders the People view from its own section` — `people-section.tsx` contains `Create user`, `AccessPreview`, `ScopeGrantForm`.
- [ ] Update `tests/route-navigation.test.ts`: sidebar href array becomes `/dashboard`, `/register`, `/admin/users`, `/admin/masters`, `/admin/workflow`, `/admin/audit`, `/admin/settings`; add `serves one user access page with URL-backed People and Roles & departments views` asserting `parseAdminTab`, `adminUsersHref`, `People`, `Roles &amp; departments`, `<PeopleSection`, `<RolesSection`, and both `aria-current` expressions.
- [ ] Run the three focused test files. Expected: FAIL (modules absent; sidebar has `/admin/roles`).
- [ ] Create `role-actions.ts` by moving `RoleFormState`, `InvalidReferenceError`, `valuesOf`, `fieldErrors`, `jsonSafe`, `mapWriteError`, `saveDepartment`, `saveCustomRole` from `admin/roles/actions.ts`. Gate with `canManageUsers`; replace both `revalidatePath("/admin/roles")` with `/admin/users`; delete `assignUserContext`.
- [ ] Create `roles-section.tsx`: query departments, custom roles (permissions + scope grants), and system roles (permissions). Render the create grid, departments section with `departments-heading`, custom-roles section with `roles-heading`, and a system-role permission editor with `system-roles-heading` containing one `ActionForm` per role over all `ACTIONS`, including `configure`. Import `DepartmentForm`/`CustomRoleForm`, `ActionForm` from `./forms`, `ACTIONS`, `SYSTEM_ROLE_LABELS`, and `updateRolePermissionsAction` from `./actions`. Remove the user list/context section and the section-level auth gate.
- [ ] Create `people-section.tsx`: query users (system role permissions, custom role permissions/scopes, personal scope grants), system roles `{id,key}`, entities, projects, claim types. Keep create user, accounts, the old role/active form (replaced in Task 4), password reset, scope grants, and the preview. Build the preview with `mergeEffectiveAccess({ rolePermissions, personalScopeGrants: user.scopeGrants, customRole: user.customRole })`. Import `SYSTEM_ROLE_LABELS`; remove the old page gate/header and local `roleLabels`.
- [ ] Replace `page.tsx` with the shell: `instant = false`, `requireUser`, `canManageUsers` → `notFound`, `parseAdminTab((await searchParams).tab)`, `PageHeader` title `Users & access`, a `<nav aria-label="User access views">` with People (`/admin/users`) and `Roles &amp; departments` (`/admin/users?tab=roles`) links carrying `aria-current`, then `tab === "roles" ? <RolesSection /> : <PeopleSection />`. Give the tab links the existing teal `focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700` convention used by the sidebar.
- [ ] Update `role-forms.tsx`: import from `@/app/(workspace)/admin/users/role-actions`; remove `UserContextForm` and the unused `SelectField` import.
- [ ] Remove the `{ href: "/admin/roles", label: "Roles & departments", icon: Users }` sidebar line. Delete `app/(workspace)/admin/roles/actions.ts`. Verify `rg "admin/roles/actions|assignUserContext" app components lib` returns nothing.
- [ ] Run the focused tests, `npm test`, and `npm run typecheck`. Expected: PASS.

No commit.

---

### Task 4: Atomic Manage access

**Files:** Modify `app/(workspace)/admin/users/actions.ts`, `app/(workspace)/admin/users/people-section.tsx`; create `tests/admin-user-access-actions.test.ts`; add one test to `tests/auth.db.test.ts` and one to `tests/admin-user-access-ui.test.ts`.

**Interfaces:** `updateUserAction(previous: FormState, formData: FormData): Promise<FormState>` accepts `userId` (required UUID), `roleId` (required system-role UUID), `customRoleId`/`departmentId` (optional; empty → `null`), `isActive` (`"on"` when checked). Returns `{ ok: true }` or `{ error }`.

**Steps:**

- [ ] Add `tests/admin-user-access-actions.test.ts` using the `vi.hoisted` + `vi.mock` pattern from `tests/master-actions.test.ts`; mock `db.$transaction`, `tx.$queryRaw`, `tx.user.{findUniqueOrThrow,count,update}`, `tx.role.findUniqueOrThrow`, `tx.customRole.findUnique`, `tx.department.findUnique`, `tx.session.deleteMany`, `logAudit`, and `refresh`:
  - `saves system role, custom role, department and active state in one transaction` — update payload contains all four; no session delete; `user.updated` and `user.context_updated` both audited; context payload includes `id`, `customRoleId`, `departmentId`.
  - `deactivation revokes sessions and records the revocation` — `session.deleteMany({ where: { userId } })`; `user.updated.after` includes `activeSessionsRevoked: true`.
  - `rejects removing the last active Super Admin before writing` — error `At least one active Super Admin must remain.`; no update/audit.
  - `rejects a missing custom role without writing` — error `Select an existing custom role.`
  - `rejects a missing department without writing` — error `Select an existing department.`
  - `refuses an actor without user-management permission` — rejects with "not allowed to manage user access"; no transaction.
- [ ] Add to `tests/admin-user-access-ui.test.ts`: `combines system role, custom role, department and active in one Manage access form` — source contains `Manage access`, `action={updateUserAction}`, all four field names, `submitLabel="Save access"`.
- [ ] Add to `tests/auth.db.test.ts`: `saving access assigns one custom role and one department atomically` — use the existing `asSuperAdmin` and `formOf` helpers; create a custom role/department, save via `updateUserAction`, assert user FKs and +1 for both audit actions, then reset FKs and delete fixtures.
- [ ] Run the focused unit test and UI test. Expected: FAIL (action ignores context; UI has no Manage access).
- [ ] Extend `updateUserAction` only. Inside the transaction: run the existing `FOR UPDATE` lock first; validate UUID syntax; load target + next role; validate referenced custom role/department; compute the existing `removesActiveAdmin`; count other active Super Admins and reject with the exact error; update `{ roleId, isActive, customRoleId, departmentId }`; if `!isActive`, delete sessions; always write `user.updated` and `user.context_updated` in that order. Exact audit payloads: `user.updated` before `{ role: target.role.key, isActive: target.isActive }`, after `{ role: nextRole.key, isActive, ...(isActive ? {} : { activeSessionsRevoked: true }) }`; `user.context_updated` before `{ id: target.id, customRoleId: target.customRoleId, departmentId: target.departmentId }`, after `{ id: target.id, customRoleId, departmentId }`.
- [ ] In `people-section.tsx`, add `customRoles`/`departments` and the user's `department` to the query. Replace the old role/active form with one `<details>` summary `Manage access` containing one `ActionForm action={updateUserAction}` with System role, Custom role (`No custom role` + inactive suffix), Department (`No department` + inactive suffix), Active, and `submitLabel="Save access"`. Add badges for custom role and department. Add a visually hidden `for {user.displayName}` to the Manage access and scope-grants summaries.
- [ ] Run the focused tests, `npm run test:db -- tests/auth.db.test.ts`, `npm run typecheck`, `npm run lint`. Expected: PASS (DB requires a reachable PostgreSQL; report a skip honestly if unavailable).

No commit.

---

### Task 5: Preview copy, scope copy, and route references

**Files:** Modify `app/(workspace)/admin/users/access-preview.tsx`, `app/(workspace)/admin/users/forms.tsx`; modify `tests/access-preview.test.ts`, `tests/terminology-and-layout.test.ts`; update `README.md`, `docs/user-guides.md`, `docs/workflow-and-audit.md`, `docs/operator-runbook.md`.

**Steps:**

- [ ] Add `tests/access-preview.test.ts` tests:
  - `preview explains that role permissions need a matching allow scope` — contains `matter access also requires an allow scope grant covering this scope`; `An active custom role adds its permissions and scopes; an inactive custom role or department is ignored at sign-in and when matching workflow targets.`; `Department is used for approval targeting, not matter access.`; `This preview checks one project, claim type, and action.`
  - `preview applies a custom-role deny merged by the shared helper` — build the user with `mergeEffectiveAccess`, render, expect `Denied for this scope.`
- [ ] Add `tests/terminology-and-layout.test.ts` test `points roles and departments at the unified users page` — `docs/user-guides.md` contains `/admin/users?tab=roles` and not ``(`/admin/roles`)``; `README.md` contains `/admin/users?tab=roles` and not ``custom roles and departments are at `/admin/roles` ``.
- [ ] Run both tests. Expected: FAIL (old copy/docs).
- [ ] Replace the preview paragraph with this exact copy: “Role permissions define actions, but matter access also requires an allow scope grant covering this scope. Matching denies override both. An active custom role adds its permissions and scopes; an inactive custom role or department is ignored at sign-in and when matching workflow targets. Department is used for approval targeting, not matter access. This preview checks one project, claim type, and action.” Update the scope-grant paragraph to say an allow assigns scope to effective role permissions, listed actions add permissions, and matching denies override allows.
- [ ] Update docs: README describes the unified page, `?tab=roles`, and the redirect; `docs/user-guides.md` rewrites the Users & access bullet and the Roles & departments bullet (path `/admin/users?tab=roles`, Manage access, old URL redirects); `docs/workflow-and-audit.md` and `docs/operator-runbook.md` point at the unified view.
- [ ] Run `npx vitest run --project unit tests/access-preview.test.ts tests/terminology-and-layout.test.ts`, then `npm run format:check`. Expected: PASS (run `npm run format` and re-check if Prettier only reformats changed files).

No commit.

---

### Task 6: Final whole-branch verification and browser checks

**Files:** none. Do not edit product code.

- [ ] Run `npm run format:check`, `npm run lint`, `npm run typecheck`, `npm test`, `npm run db:validate`, `git diff --check`, `git diff --stat`, and `git status --short`. Expected: commands PASS; `git diff --check` produces no output; `git status --short` lists only the intended code/test/doc changes and confirms `prisma/schema.prisma`, `prisma/migrations/**`, `package.json`, and `package-lock.json` are untouched.
- [ ] Run `npm run test:db -- tests/auth.db.test.ts`. Expected: PASS when PostgreSQL is reachable; otherwise record the exact connection error and do not claim a full pass.
- [ ] Run `npm run build`. Expected: PASS.
- [ ] Start `npm run dev`, sign in as the seeded Super Admin (`admin`, password from `SEED_ADMIN_PASSWORD`), and check in a real browser:
  1. `/admin/users`: People current, header, create user, accounts, Manage access, scope grants, preview; one sidebar Users & access item.
  2. `/admin/roles?legacy=1#roles-heading`: lands on `/admin/users?legacy=1&tab=roles#roles-heading`; roles view; `Custom roles` heading visible; no `User context`; no redirect loop on Back/Forward.
  3. Click Roles & departments → `?tab=roles`; reload preserves; click People → `/admin/users`; Back/Forward follows the URL.
  4. Open Manage access on a non-Super-Admin test user; choose system role, custom role, department, toggle Active; save; badges/values persist after reload; preview reflects active custom-role permissions/scopes; inactive options show `(inactive)` and are ignored.
  5. On a disposable DB with exactly one active Super Admin, attempt deactivation; expect `At least one active Super Admin must remain.`, no change, values retained; otherwise record this as covered by the DB test. Optionally delete a custom role in another tab and save a stale selection; expect `Select an existing custom role.`
  6. Roles view: save a department, a custom role, and a system role's permissions; all persist after reload; no User context form/list. Do not remove `configure` from the acting Super Admin's system role on a shared environment; use a non-critical role or restore it immediately.
  7. Keyboard: tab links, summary, all four fields; disclosure opens/closes; error is announced; no console errors or hydration warnings.
- [ ] Dispatch one fresh whole-branch reviewer with the spec, this plan, `git diff`, and `git status`. Ask it to check spec coverage, redirect semantics, merge parity, atomicity/last-admin locking, audit names, form preservation, schema/dependency/lockfile stillness, and Review Focus coverage. Fix confirmed findings and re-run Steps 1-3.
- [ ] Record commands, DB status, browser results, reviewer findings, and any limitation in the task report. Do not commit.

---

## Self-Review

**Spec coverage:** Task 1 covers merge parity; Task 2 covers canonical route/redirect; Task 3 covers tabbed page, one sidebar item, and section move; Task 4 covers one-each assignments, atomic save, lock, session revocation, both audit events, and form preservation; Task 5 covers preview copy and docs; Task 6 covers full verification and browser behavior.

**Step scan:** Each step names the file, signature, test, or command and its expected result. No TBDs, no "handle edge cases", no commit steps, no full implementation transcript.

**Type consistency:** `AccessGrant`/`EffectiveAccessInput`/`EffectiveAccess`/`mergeEffectiveAccess` are defined in Task 1 and used unchanged later. `ADMIN_TABS`/`AdminTab`/`AdminSearchParams`/`SYSTEM_ROLE_LABELS`/`parseAdminTab`/`adminUsersHref`/`legacyRolesRedirectHref` are defined in Task 2 and used unchanged later. `updateUserAction` keeps its name and signature. `RoleFormState`/`saveDepartment`/`saveCustomRole` move to `role-actions.ts`; `updateRolePermissionsAction` stays in `actions.ts`.

**Review Focus coverage:** (1) Task 2 tests + browser 2; (2) Task 1 inactive test + Task 4 UI + browser 4; (3) Task 3/Task 4 gate tests; (4) Task 4 last-admin unit/DB tests + browser 5; (5) Task 1 configure/dedupe/deny tests + Task 5 custom-deny test.

**Known limitations:** The fragment is inherited by the browser from the 308 Location, not read by the server; the sidebar no longer links to `/admin/roles`. The DB suite needs PostgreSQL. Every successful access save writes both audit rows; unchanged field groups carry identical before/after values, preserving both event names.
