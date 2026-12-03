# Unified User Access: `/admin/users` with People and Roles & departments

| Field     | Value                                                                                                   |
| --------- | ------------------------------------------------------------------------------------------------------- |
| Status    | Approved design; documentation-only phase                                                               |
| Date      | 2026-12-03                                                                                              |
| Branch    | `feat/unify-user-role-management`                                                                       |
| Audience  | Implementers, reviewers, security reviewers, and administrators maintaining user access                 |
| Scope     | Design and behaviour specification only. No product, schema, dependency, or test changes in this phase. |
| Companion | A separate implementation plan owns task sequencing, file edits, and test execution.                    |

## 1. Intent / why

User access is currently split across two administration pages. `/admin/users` owns account creation, the stable system role, activation, personal scope grants, password reset, and an access preview. `/admin/roles` owns departments, custom roles, and a generic “User context” form that attaches one custom role and one department to an arbitrary user.

That split creates four concrete problems:

1. **The user is not the unit of editing.** An administrator changes a user's system role on `/admin/users`, then navigates to `/admin/roles` to attach a custom role or department. The user card on `/admin/users` does not show either attachment.
2. **The access preview can lie.** `AccessPreview` receives the system role and personal scope grants only. It does not receive an active custom role's permissions or scope grants, so it can under-report or misrepresent effective access relative to `getCurrentUser()`.
3. **There are two editing paths for the same user record.** The generic “User context” form is a second, weaker path that can change `customRoleId` and `departmentId` without the account card, the activation state, or the last-active-Super-Admin lock being in view.
4. **Navigation and documentation imply two destinations.** The sidebar exposes “Users & access” and “Roles & departments” as peers even though both configure the same access model.

The approved design consolidates the destination and the merge logic: one canonical page at `/admin/users` with URL-backed People and Roles & departments views, one atomic per-user access save, and one shared effective-access merge used by both sign-in and the preview.

## 2. Goals

- Make `/admin/users` the single canonical administration destination for users, and move roles/departments configuration into a second URL-backed view of that page.
- Keep the People view as the default and keep `/admin/roles` links working permanently.
- Edit a user's system role, optional custom role, optional department, and active flag as one atomic “Manage access” save.
- Preserve the existing last-active-Super-Admin lock, session revocation on deactivation, and audit vocabulary.
- Make the access preview evaluate exactly the same effective permissions and scope grants that `getCurrentUser()` builds at sign-in.
- Keep personal scope grants and password reset on the People view as separate operations.
- Remove the generic “User context” form/list from the administration UI.
- Keep the sidebar to one “Users & access” item.
- Make the change without a Prisma schema, dependency, or lockfile change.

## 3. Non-goals / anti-goals

- **No many-to-many assignment.** A user still has at most one custom role and at most one department.
- **No new authorization model.** `can()`, `canAny()`, `scopeWhere()`, `projectScopeWhere()`, and `claimTypeScopeWhere()` keep their current semantics.
- **No change to workflow approval matching.** Departments and custom roles remain dynamic approval targets resolved by the existing workflow code.
- **No schema, migration, seed, dependency, or lockfile change.**
- **No custom-role `configure` capability.** Custom roles remain additive for non-`configure` actions only.
- **No bulk access editing.** Access is edited one user at a time.
- **No redesign of the custom-role scope editor.** The existing permissions plus JSON scope-grant editor remains, merely relocated.
- **No change to account creation to accept a custom role or department.** A new account gets its system role at creation; custom role and department are assigned afterwards through “Manage access”.
- **No change to password policy, session lifetime, lockout, or sign-in.**
- **No product or documentation edits in this design-only phase.** This file is the only write.

## 4. Constraints

### 4.1 Repository and stack constraints

- Next.js `16.4.6` App Router, React `19.3.0`, Prisma `7.10.1`, TypeScript, Vitest.
- Route pages receive `searchParams` as `Promise<Record<string, string | string[] | undefined>>`; the repository already awaits it in `/claims`, `/correspondence`, `/matters`, `/dashboard`, and `/admin/audit`.
- A permanent redirect from a Server Component must use `permanentRedirect()`; the installed Next.js documentation states that this serves a **308** response outside a Server Action or a streamed client-side redirect (`node_modules/next/dist/docs/01-app/03-api-reference/04-functions/permanentRedirect.md`).
- The repository's existing helper pattern is `app/(workspace)/claims/page.tsx`: `await searchParams`, then `return permanentRedirect(helper(await searchParams))`. The roles redirect must perform this directly in the page component, without a `<Suspense>` boundary, so the response is a real 308 rather than a streamed fallback followed by a client-side meta redirect.
- The workspace shell is `app/(workspace)`; `/admin/users` and `/admin/roles` are real routes and are not handled by `app/(workspace)/[...section]/page.tsx`.
- The existing users page opts out of instant-navigation validation with `export const instant = false`. Preserve that route-segment setting on the canonical page unless the implementation plan verifies a replacement is required.

### 4.2 Behavioural invariants

- `canManageUsers(user)` remains `user.role.key === "SUPER_ADMIN" && can(user, "configure")`.
- Every Server Action continues to re-check authorization; no action may trust the rendered page or hidden fields for the actor's capability.
- The last active Super Admin cannot be deactivated or demoted; the exact error is `At least one active Super Admin must remain.`
- Deactivating a user deletes all of that user's sessions. A deactivated user is rejected by `getCurrentUser()` even if a session row survives.
- Custom role and department are optional foreign keys on `User`; an empty form value clears the association.
- An inactive custom role or inactive department is ignored at sign-in by `getCurrentUser()`.
- Audit action names `user.updated` and `user.context_updated` remain valid and keep their existing payload shapes.

### 4.3 Test and documentation constraints

- `tests/route-navigation.test.ts` asserts the exact sidebar href list and currently includes `/admin/roles`; that expectation must be intentionally updated, not bypassed.
- `tests/access-preview.test.ts` imports `AccessPreview` from `@/app/(workspace)/admin/users/access-preview` and renders it with `user`, `active`, `projects`, and `claimTypes`. Those required props and the asserted strings must remain valid.
- `tests/auth.db.test.ts` imports `createUserAction`, `createScopeGrantAction`, `resetUserPasswordAction`, and `updateUserAction` from `@/app/(workspace)/admin/users/actions`; `updateUserAction` must keep that export name and its last-admin error.
- `tests/dashboard-chrome.test.ts` asserts the existence of `app/(workspace)/admin/users/{page.tsx,actions.ts,forms.tsx,access-preview.tsx}`.
- `tests/authz.test.ts` constrains `can()`, `canAny()`, `scopeWhere()`, `projectScopeWhere()`, and `claimTypeScopeWhere()`.
- `README.md`, `docs/user-guides.md`, `docs/workflow-and-audit.md`, and `docs/operator-runbook.md` currently point at `/admin/roles`; the redirect keeps those links functional, but the companion plan should update the wording.

### 4.4 Change budget

No Prisma schema edit, migration, `package.json`, `package-lock.json`, seed, or generated-client change is permitted. The design must fit the existing `User.customRoleId` and `User.departmentId` columns.

## 5. Current state

### 5.1 `/admin/users` — exists, must be restructured

`app/(workspace)/admin/users/page.tsx` is an async Server Component named `UsersPage` with `export const instant = false`. It:

- calls `requireUser()` and calls `notFound()` unless `canManageUsers(actor)`;
- loads, in one `Promise.all`:
  - users ordered by `username`, selecting `id`, `username`, `displayName`, `email`, `isActive`, `mustChangePassword`, `role { id, key, permissions }`, and `scopeGrants` ordered by `id`;
  - all system roles ordered by `key`, including permissions ordered by `action`;
  - entities, projects, and claim types ordered by `code`;
- renders:
  - a local “User access” header;
  - **Create user** (`createUserAction`: username, display name, email, temporary password, system role);
  - **Accounts**, one article per user with:
    - badges for system role, active/inactive, and password-change-required;
    - an `updateUserAction` form with only `roleId` and `isActive`, labelled “Save account”;
    - a `resetUserPasswordAction` form;
    - a “Scope grants (n)” `<details>` with the personal grants list, a remove form per grant, and `ScopeGrantForm`;
    - `AccessPreview` with `user={{ role: user.role, scopeGrants: user.scopeGrants }}`;
  - **Role permissions**, one `updateRolePermissionsAction` form per system role over all `ACTIONS`, including `configure`.

It does **not** select or render `customRoleId`, `customRole`, `departmentId`, or `department`. It has no `searchParams`, no tab state, and no concept of the Roles & departments view.

### 5.2 `/admin/roles` — exists, becomes a redirect-only route

`app/(workspace)/admin/roles/page.tsx` renders `RolesPage`, which wraps `RoleContent` in `<Suspense fallback={<PageLoading />}>` and a `PageHeader` titled “Roles & departments”. `RoleContent`:

- calls `requireUser()` and calls `notFound()` unless `user.role.key === "SUPER_ADMIN" && can(user, "configure")`;
- loads departments ordered by name, custom roles ordered by name with permissions and scope grants, and users ordered by display name selecting `id`, `displayName`, `customRoleId`, `departmentId`;
- renders `DepartmentForm` (create-only; no record is passed), `CustomRoleForm`, a Departments section with `id="departments-heading"`, a Custom roles section with `id="roles-heading"`, and a User context section with `id="user-context-heading"` containing `UserContextForm` plus a read-only user list.

The generic user list and form exist only to assign `customRoleId`/`departmentId`; they are removed by this design.

### 5.3 `getCurrentUser()` — exists, merge must be extracted

`lib/auth/index.ts` (`getCurrentUser()`, approximately lines 185–312) performs the effective-access merge on every authenticated request:

- returns `null` for a missing session or an inactive user;
- selects `department { isActive }`, `customRole { id, isActive, permissions, scopeGrants }`, the system role with permissions, and personal `scopeGrants`;
- treats an inactive custom role as absent (`customRole = null`);
- filters `configure` out of custom-role permissions;
- copies the system-role permissions, then appends each custom-role permission whose action is not already present (dedupe by action, system first);
- maps custom-role scope grants, filtering `configure` out of each grant's `actions`; a grant whose action list becomes empty is retained but can never match;
- returns `scopeGrants: [...personalScopeGrants, ...customGrants]` (personal first);
- returns `systemPermissions` and `personalScopeGrants` for callers that need the unmerged sources;
- returns `customRoleId: null` when the custom role is inactive and `departmentId: null` when the department is inactive.

`AccessPreview` and the `/admin/users` page do not call this merge today. `lib/workflow.ts` has separate snapshot-based merge logic for approval eligibility (`userAtPublishedSnapshot`, and the candidate filter around lines 570–600); it is not used by the admin preview and is outside this design's change surface.

### 5.4 Schema — exists, unchanged

| Model                               | Relevant fields                                                                                       | Consequence                                                                                                                                           |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `User` (`prisma/schema.prisma:203`) | `roleId String`, `departmentId String?`, `customRoleId String?`, relations `department`, `customRole` | One system role, at most one department, at most one custom role                                                                                      |
| `Role` / `RolePermission`           | `Role.key` unique; permission primary key `(roleId, action)`                                          | Stable system role identity and baseline permissions                                                                                                  |
| `UserScopeGrant`                    | `userId`, `effect`, optional `entityId`/`projectId`/`claimTypeId`, `actions Action[]`                 | Personal allow/deny scope grants                                                                                                                      |
| `Department` (`:468`)               | `name` unique, `code` unique, `isActive`, `users`, approval targets                                   | Workflow approval target; not an authorization scope                                                                                                  |
| `CustomRole` (`:480`)               | `key` unique, `name`, `isActive`, `users`, permissions, scope grants, approval targets                | Additive role identity and scope; valid approval target                                                                                               |
| `CustomRolePermission` (`:491`)     | primary key `(roleId, action)`                                                                        | Additive permissions; `saveCustomRole` filters `configure` out of permission selections, and `customRoleScopeGrantsSchema` rejects it in scope grants |
| `CustomRoleScopeGrant` (`:499`)     | `roleId`, `effect`, optional scope IDs, `actions`                                                     | Additive scope grants                                                                                                                                 |

No migration is required. The single optional foreign keys already express the approved cardinality.

### 5.5 Existing tests and documentation that constrain the work

| File                             | Constraint                                                                                                                                                                                                                                |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tests/route-navigation.test.ts` | Lines 78–104 assert the exact sidebar href list: `/dashboard`, `/register`, `/admin/users`, `/admin/masters`, `/admin/workflow`, `/admin/roles`, `/admin/audit`, `/admin/settings`. The list must change to remove `/admin/roles`.        |
| `tests/access-preview.test.ts`   | Lines 41–57 render `AccessPreview` and assert `Denied for this scope.`, `Access unavailable: account inactive.`, and `Add a project and claim type`.                                                                                      |
| `tests/auth.db.test.ts`          | Lines 308–383 exercise rejected `createUserAction`, `createScopeGrantAction`, and `resetUserPasswordAction` calls and assert no audit/user/grant writes. Lines 385–421 exercise `updateUserAction` and the last-active-Super-Admin error. |
| `tests/dashboard-chrome.test.ts` | Lines 278–301 assert the users route files exist and the catch-all has no `admin/users` entry.                                                                                                                                            |
| `tests/authz.test.ts`            | Lines 29–131 and 215–292 constrain deny precedence, scope requirements, the `configure` special case, and Super Admin behaviour.                                                                                                          |
| `tests/workflow-config.test.ts`  | Lines 26–81 constrain `targetMatchesUser` for system role, custom role, department, and named-user targets.                                                                                                                               |
| `README.md`                      | Lines 118–121 and 132 document `/admin/users` and `/admin/roles`.                                                                                                                                                                         |
| `docs/user-guides.md`            | Lines 52–57 and 72–74 document both destinations.                                                                                                                                                                                         |
| `docs/workflow-and-audit.md`     | Lines 109–117 say custom roles and departments are maintained at `/admin/roles`.                                                                                                                                                          |
| `docs/operator-runbook.md`       | Lines 143 and 160–163 reference `/admin/roles` and `/admin/users`.                                                                                                                                                                        |

### 5.6 Exists versus target

| Capability                | Today                                            | Target                                                      |
| ------------------------- | ------------------------------------------------ | ----------------------------------------------------------- |
| Canonical admin route     | `/admin/users` and `/admin/roles` are peers      | `/admin/users`                                              |
| Tab state                 | None                                             | `?tab=roles`; People is the default                         |
| System role assignment    | On the user card                                 | In “Manage access”                                          |
| Custom role assignment    | Generic user-context form on `/admin/roles`      | In “Manage access”                                          |
| Department assignment     | Generic user-context form on `/admin/roles`      | In “Manage access”                                          |
| Active flag               | On the user card                                 | In “Manage access”                                          |
| Atomic access save        | No; role/active and context are separate actions | Yes; one transaction                                        |
| Access preview source     | System role plus personal grants                 | Shared effective-access merge, including active custom role |
| Roles/departments editors | Separate page                                    | Roles & departments view of `/admin/users`                  |
| Generic user-context form | Exists                                           | Removed                                                     |
| Sidebar items             | Two                                              | One “Users & access”                                        |
| `/admin/roles`            | Real page                                        | Permanent 308 redirect                                      |
| Schema                    | Single optional FKs                              | Unchanged                                                   |

## 6. Recommended architecture

### 6.1 Route map

```text
/admin/users                  -> People (default)
/admin/users?tab=roles        -> Roles & departments
/admin/roles                  -> 308 /admin/users?tab=roles
```

`/admin/users` is the only canonical destination. `/admin/roles` remains a permanent compatibility route and performs no database work of its own.

### 6.2 File and component decomposition

| Path                                             | Status                | Responsibility                                                                                                                                                                                                                                                            |
| ------------------------------------------------ | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app/(workspace)/admin/users/page.tsx`           | Rewrite               | Server gate (`requireUser`, `canManageUsers` → `notFound`), parse the tab, render the `PageHeader`, tab navigation, and one section. Keep `export const instant = false`; await `searchParams` directly. A `Suspense` fallback is optional, not required for correctness. |
| `app/(workspace)/admin/users/people-section.tsx` | New                   | Server component for People: create user, account cards, “Manage access”, reset password, personal scope grants, access previews. Owns the People-tab queries.                                                                                                            |
| `app/(workspace)/admin/users/roles-section.tsx`  | New                   | Server component for Roles & departments: departments, custom roles, and system-role permission editors. Owns the Roles-tab queries. No user-context form/list.                                                                                                           |
| `app/(workspace)/admin/users/forms.tsx`          | Existing              | Keep `ActionForm`, `ScopeGrantForm`, and the `useFormSubmission` reset-on-success behaviour. The atomic “Manage access” form can reuse `ActionForm`; no separate client form is required.                                                                                 |
| `app/(workspace)/admin/users/access-preview.tsx` | Existing, extend copy | Keep the required `user`, `active`, `projects`, `claimTypes` props and all asserted strings. The plan updates the explanatory copy; no new prop is required.                                                                                                              |
| `app/(workspace)/admin/users/actions.ts`         | Existing, extend      | Keep `createUserAction`, `updateUserAction`, `resetUserPasswordAction`, `createScopeGrantAction`, `deleteScopeGrantAction`. `updateUserAction` becomes the atomic access save.                                                                                            |
| `app/(workspace)/admin/users/role-actions.ts`    | New                   | Move `saveDepartment` and `saveCustomRole` here. Keep `RoleFormState`. Delete `assignUserContext`. `updateRolePermissionsAction` stays in `actions.ts` to avoid duplicating the shared `submit`/`selectedActions` helpers.                                                |
| `app/(workspace)/admin/roles/page.tsx`           | Replace               | Redirect-only page: `export const instant = false`, await `searchParams`, `return permanentRedirect(legacyRolesRedirectHref(query))`. No auth check, no DB query, and no `<Suspense>` wrapper, so the response is a 308.                                                  |
| `app/(workspace)/admin/roles/actions.ts`         | Remove                | `saveDepartment`, `saveCustomRole`, and their helpers move to `role-actions.ts`; `assignUserContext` is deleted; `updateRolePermissionsAction` remains in `actions.ts`.                                                                                                   |
| `components/roles/role-forms.tsx`                | Existing, trim        | Keep `DepartmentForm` and `CustomRoleForm`; remove `UserContextForm`; import actions from the new path.                                                                                                                                                                   |
| `components/app-sidebar.tsx`                     | Existing              | Remove the `/admin/roles` item; keep one `/admin/users` item labelled “Users & access”.                                                                                                                                                                                   |
| `lib/authz.ts`                                   | Existing, extend      | Add the pure shared merge helper (`AccessGrant`, `EffectiveAccessInput`, `EffectiveAccess`, `mergeEffectiveAccess`). No `server-only` import, so it can be unit tested and used to build the server-rendered preview input.                                               |
| `lib/admin-access.ts`                            | New                   | Pure navigation and label helpers: `ADMIN_TABS`, `AdminTab`, `AdminSearchParams`, `SYSTEM_ROLE_LABELS`, `parseAdminTab`, `adminUsersHref`, `legacyRolesRedirectHref`.                                                                                                     |

The existing `components/roles/role-forms.tsx` is already a client component. `DepartmentForm` and `CustomRoleForm` keep their current fields and validation; only their import path and the removed `UserContextForm` change.

### 6.3 Page composition and data flow

```text
UsersPage (server)
  ├─ requireUser()
  ├─ canManageUsers(actor) ? continue : notFound()
  ├─ parseAdminTab(query.tab)
  ├─ PageHeader "Users & access"
  ├─ tab links (server-rendered, aria-current)
  └─ tab === "roles" ? RolesSection : PeopleSection
```

- The page-level gate is performed once and covers both sections. Both sections require the same capability, matching today's `/admin/users` and `/admin/roles` gates.
- Each view owns its own queries. The People view does not load custom-role/department editor data unless it needs the option lists; the Roles view does not load users or matter masters because the generic user-context UI is gone.
- No tab data is fetched on the client. Tabs are ordinary server-rendered links; a tab change is a normal navigation with `searchParams`.

**People view query shape.** One `db.user.findMany` should select the system role with permissions, the custom role with `id`, `name`, `isActive`, permissions and scope grants, the department with `id`, `name`, `isActive`, and the personal scope grants. For each user, call the shared merge helper once and pass the resulting `AuthorizationUser` to `AccessPreview`. Also load system roles, custom roles, departments, entities, projects, and claim types for the create and scope-grant forms.

**Roles view query shape.** Load system roles with permissions, custom roles with permissions and scope grants, and departments. No user list is needed. Render the system-role permission editor, the custom-role create/edit forms and list, and the department create form and list.

### 6.4 Shared effective-access helper

`lib/authz.ts` exports a pure function used by `getCurrentUser()` and by the People section:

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

Contract:

- An absent or inactive custom role contributes nothing and yields `customRoleId: null`.
- `permissions` is the system permission list, then active custom permissions whose action is not already present. `configure` is filtered out of the custom contribution.
- `scopeGrants` is personal grants first, then active custom-role grants with `configure` removed from each grant's actions.
- Department resolution stays in `getCurrentUser()`: the department is not part of `AuthorizationUser` and must not be folded into scope grants.
- `getCurrentUser()` continues to expose `systemPermissions` and `personalScopeGrants` from the raw session fields; the helper does not need to return them.

`getCurrentUser()` should keep `role.key` as the stable system role key, use `permissions` for `role.permissions`, use `scopeGrants`, and set `customRoleId` from the helper. The People section builds the preview input as:

```ts
{
  role: { key: user.role.key, permissions: effective.permissions },
  scopeGrants: effective.scopeGrants,
}
```

This keeps `AccessPreview`'s required `AuthorizationUser` shape intact.

### 6.5 Action boundaries

| Module                  | Export                                             | Gate             | Success invalidation             |
| ----------------------- | -------------------------------------------------- | ---------------- | -------------------------------- |
| `users/actions.ts`      | `createUserAction`                                 | `canManageUsers` | `refresh()`                      |
| `users/actions.ts`      | `updateUserAction` (atomic access save)            | `canManageUsers` | `refresh()`                      |
| `users/actions.ts`      | `resetUserPasswordAction`                          | `canManageUsers` | `refresh()`                      |
| `users/actions.ts`      | `createScopeGrantAction`, `deleteScopeGrantAction` | `canManageUsers` | `refresh()`                      |
| `users/actions.ts`      | `updateRolePermissionsAction`                      | `canManageUsers` | `refresh()`                      |
| `users/role-actions.ts` | `saveDepartment`, `saveCustomRole`                 | `canManageUsers` | `revalidatePath("/admin/users")` |

- Keep `requireConfigurator()` in both modules. Every action re-checks the actor; hidden fields never grant capability. `canManageUsers` is exactly `SUPER_ADMIN` plus `can("configure")`, so this preserves the old role-actions gate.
- Replace every `revalidatePath("/admin/roles")` with the canonical pathname `/admin/users`. A path revalidation of `/admin/users` covers both tab URLs; the redirect page is not the data owner.
- `assignUserContext` is deleted. Its behaviour is absorbed into `updateUserAction`, so there is no second write path for `customRoleId`/`departmentId`.
- `updateRolePermissionsAction` remains a per-system-role replacement of `RolePermission` rows and keeps the `role.permissions_updated` audit event.

### 6.6 Atomic “Manage access” form

`updateUserAction` keeps its export name and existing error contract, but accepts the full access form:

| Field          | Type                 | Semantics                                                                  |
| -------------- | -------------------- | -------------------------------------------------------------------------- |
| `userId`       | hidden string        | Target user                                                                |
| `roleId`       | required string      | System role                                                                |
| `customRoleId` | string, may be empty | Empty → `null`; inactive roles are assignable but ignored at sign-in       |
| `departmentId` | string, may be empty | Empty → `null`; inactive departments are assignable but ignored at sign-in |
| `isActive`     | checkbox `"on"`      | Absent → `false`, matching current checkbox semantics                      |

The form is rendered inside a native `<details>` whose summary is “Manage access”. It reuses `ActionForm` and therefore the existing `useFormSubmission` behaviour: submit through `startTransition`, reset only when the action returns `{ ok: true }`, and never reset on `{ error }`. No `key` or remount may be tied to the action state, or entered values would be lost on validation failure.

Absent `customRoleId`/`departmentId` are treated as empty. The rendered UI always submits both selects; the rule only defines behaviour for programmatic callers such as the existing database test.

## 7. Alternatives and tradeoffs

| Alternative                                                                                     | Why it is not chosen                                                                                                                                             | Tradeoff accepted                                                                                         |
| ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Keep `/admin/users` and `/admin/roles` as two pages and cross-link them                         | Preserves the split mental model and the second write path; the user card still cannot show or preview context                                                   | Less code movement, but the original problems remain                                                      |
| Make `/admin/roles` the canonical page and put People in a tab there                            | `/admin/users` is the established, documented, and tested user destination; roles are configuration, not the primary daily task                                  | The roles URL becomes a permanent redirect instead                                                        |
| One mega-form covering access, personal grants, password reset, and role/department definitions | A password reset or grant edit would share a transaction and error surface with access changes; secret handling and add/remove list semantics are different      | Four access fields are atomic; grants and password reset stay separate                                    |
| Make custom roles and departments many-to-many on `User`                                        | Requires join tables, migration, seed, approval-target ambiguity, and a new workflow matching model; no approved requirement                                     | One custom role and one department per user; composite roles must be modelled as a new single custom role |
| Duplicate the merge in `AccessPreview` instead of sharing a helper                              | Guarantees future drift and would make the preview disagree with sign-in                                                                                         | The helper becomes the single place for merge rules and must be tested                                    |
| Path-based tabs, e.g. `/admin/users/people` and `/admin/users/roles`                            | Adds routes and redirects, while the approved canonical route is `/admin/users`; query-backed tabs match the existing `/claims/[id]?tab=` pattern                | `?tab=roles` is less pretty but bookmarkable and server-rendered                                          |
| Keep the generic “User context” form for convenience                                            | It is a second, weaker write path that bypasses the account card, atomic save, and last-admin context; it also keeps a user list that duplicates the People view | Admins must use the user card, which is the intended single path                                          |
| Emit one combined audit event for a combined save                                               | `user.updated` and `user.context_updated` are established action names with existing filters and history; renaming or collapsing loses meaning                   | A successful access save writes both rows in one transaction                                              |
| Client-only tab state (no URL)                                                                  | Loses bookmarking, refresh persistence, back/forward behaviour, and direct links from the legacy route                                                           | Every tab switch is a server navigation                                                                   |

## 8. Material decision: one custom role and one department per user

**Decision.** `User.customRoleId` and `User.departmentId` remain single optional foreign keys. A user may have zero or one custom role and zero or one department.

**Why.**

- The schema already expresses exactly this cardinality (`prisma/schema.prisma:210-211`, relations at `:233-234`), and the approved change budget forbids schema edits.
- Workflow approval targeting is singular. `lib/workflow.ts` builds `approvalCandidate` from one `departmentId` and one `customRoleId`; `lib/workflow-config.ts` `targetMatchesUser` compares one target ID to one candidate field. Multiple memberships would require a different matching rule and a migration.
- The custom role is an additive identity layered over the stable system role. It is not a replacement for `Role.key`, and the UI and audit model both assume one current custom role.
- Department represents one organisational home for approval routing, not a set of scopes. Multiple departments would introduce routing ambiguity without an approved use case.

**Consequences.**

- A user who needs the union of two custom-role permission sets needs a composite custom role, not two assignments.
- Reassigning a custom role or department is a single-field change with an audit event; there is no membership table to reconcile.
- Inactive associations remain stored but are ignored at sign-in (`customRoleId`/`departmentId` become `null` in the current user), so reactivating the role or department restores the association without re-editing the user.
- No migration, seed, dependency, or generated-client change is needed.

## 9. Route and interaction semantics

### 9.1 Canonical route and tab parsing

| URL                                 | View                     |
| ----------------------------------- | ------------------------ |
| `/admin/users`                      | People                   |
| `/admin/users?tab=people`           | People                   |
| `/admin/users?tab=roles`            | Roles & departments      |
| `/admin/users?tab=<anything else>`  | People                   |
| `/admin/users?tab=roles&tab=people` | Roles (first value wins) |

- `tab` is read from the awaited `searchParams`; an array uses its first element, matching `app/(workspace)/claims/[id]/page.tsx`.
- Values are case-sensitive. `Roles`, `ROLES`, and unknown values fall back to People.
- An invalid tab does **not** redirect or 404; it renders People and leaves the URL unchanged. This avoids redirect loops and matches the matter-tab behaviour.
- The People link is `/admin/users` (no `tab` parameter), so the default URL is canonical. The Roles link is `/admin/users?tab=roles`.
- Tab links do not preserve unrelated query parameters. The legacy redirect preserves them once for compatibility, but switching tabs canonicalises to the two known URLs.

### 9.2 Navigation and accessibility

- Use a `<nav aria-label="User access views">` containing two `<Link>` elements, not `role="tablist"`/`role="tabpanel"`.
- The active link carries `aria-current="page"`. Inactive links are ordinary links.
- URL-backed links are chosen over ARIA tabs because each view is a server navigation with its own document state; this avoids implementing arrow-key roving focus and panel `aria-controls` semantics that would not survive a full navigation cleanly.
- The page has one `<h1>` (“Users & access”) and section `<h2>` headings. The roles view keeps `id="departments-heading"` and `id="roles-heading"` exactly; the system-role editor gets its own section heading with `id="system-roles-heading"`.
- Each repeated `<details>` summary whose text would otherwise be ambiguous should include the user's display name in its accessible text (visually hidden if necessary). At minimum, “Manage access” and “Scope grants” carry a visually hidden `for {displayName}`; the preview remains inside the user's `<article>` with its `<h3>` name.
- Focus styles should follow the existing teal focus-visible convention used by the sidebar and matter tabs.

### 9.3 Legacy redirect, query, and fragment rules

`legacyRolesRedirectHref(query)`:

1. Iterate the incoming query entries in order.
2. Drop every exact `tab` key, including repeated values.
3. Preserve every other non-empty key, including repeated keys (`foo=1&foo=2`). For an array value, append each non-empty element in order. Empty values are dropped, matching `registerRedirectHref` in `lib/matters.ts`.
4. Append exactly one `tab=roles` at the end.
5. Return `/admin/users?tab=roles` when no other parameters survive.

Examples:

| Request                                  | 308 `Location`                       | Browser URL after fragment inheritance             |
| ---------------------------------------- | ------------------------------------ | -------------------------------------------------- |
| `/admin/roles`                           | `/admin/users?tab=roles`             | `/admin/users?tab=roles`                           |
| `/admin/roles?tab=people`                | `/admin/users?tab=roles`             | `/admin/users?tab=roles`                           |
| `/admin/roles?foo=1&foo=2#roles-heading` | `/admin/users?foo=1&foo=2&tab=roles` | `/admin/users?foo=1&foo=2&tab=roles#roles-heading` |
| `/admin/roles#departments-heading`       | `/admin/users?tab=roles`             | `/admin/users?tab=roles#departments-heading`       |

**Fragment inheritance.** Fragments are never sent to the server, so the redirect cannot copy or rewrite them. Under RFC 9110 §10.2.2, a 3xx `Location` without a fragment causes the user agent to inherit the original request's fragment. The redirect target therefore intentionally has no fragment. Meaningful legacy anchors continue to resolve because the new roles view keeps the exact IDs `departments-heading` and `roles-heading`. The old `user-context-heading` section is removed, so links to that anchor land at the top of the roles tab rather than at a missing section; that break is intentional because the section no longer exists.

**Why the redirect page must not be auth-gated or Suspense-wrapped.** A 308 is a permanent, cacheable response. Gating it behind the session would make the permanent response depend on authentication state and could cache a login redirect for a bookmarked admin URL. Wrapping the redirect in `<Suspense>` risks committing a fallback before the redirect resolves, which turns the response into a streamed document with a client-side meta redirect instead of the required 308. The redirect page only awaits `searchParams` and calls `permanentRedirect`; authorization happens at `/admin/users`, which both tabs share.

### 9.4 Disclosures, forms, and reset behaviour

- **Manage access** is one `<details>` disclosure containing one `<form>` with the four access fields and one “Save access” button. It is closed by default.
- **Scope grants** remain a separate disclosure with the existing list, remove buttons, and `ScopeGrantForm`; they are not part of the atomic form.
- **Password reset** remains a separate form with its own temporary-password field and its own audit event.
- **Preview effective access** remains a separate disclosure.
- On validation failure, the Server Action returns `{ error }` without calling `refresh()`. The disclosure stays open, uncontrolled fields keep the administrator's entries, and `FormError` announces the error through `role="alert"`/`aria-live`.
- On success, `refresh()` runs and `useFormSubmission` calls `form.reset()` only when `state.ok` is true. The refreshed server values become the new defaults.
- Do not render the form with a state-dependent `key`, do not call `router.refresh()` before returning an error, and do not convert the form to `action={serverAction}`, which would allow React's automatic form reset to discard entries on failure.

### 9.5 Empty and invalid references

- Empty `customRoleId` or `departmentId` clears the association (`null`).
- Inactive custom roles and departments appear in the selects with an “(inactive)” suffix. Assigning one is allowed; the preview and sign-in ignore it until it is reactivated.
- A referenced custom role, department, or system role that no longer exists must produce a form error inside the transaction and roll back all writes. No partial access update is permitted.
- Invalid action keys, invalid grant effects, and invalid project/entity combinations keep their existing validation messages and no-write behaviour.

## 10. Access semantics

### 10.1 Effective merge algorithm

The helper and `getCurrentUser()` implement exactly this order:

1. **Resolve the custom role.** If `customRole` is `null` or `customRole.isActive` is false, treat it as absent for permissions, scopes, and `customRoleId`.
2. **Collect custom permissions.** Take the active custom role's permissions and remove every `configure` action.
3. **Merge permissions.** Start with a copy of the system role's permissions. For each custom permission, append it only if no existing entry has the same action. The system role is first; custom entries are additive and deduped by action.
4. **Map custom grants.** For each active custom-role scope grant, preserve `effect`, `entityId`, `projectId`, and `claimTypeId`, and remove `configure` from `actions`. Do not otherwise change scope matching. A grant whose `actions` becomes empty is retained but cannot match any action.
5. **Append grants.** The effective `scopeGrants` array is the personal grants in their existing order followed by the mapped custom grants. Deny precedence does not depend on array order because `can()` checks all denies first, but the order is stable for display and diagnostics.
6. **Resolve the department separately.** `departmentId` is the stored ID only when the department exists and `isActive` is true; otherwise it is `null`. The department never contributes permissions or scope grants.
7. **Keep the stable system role key.** The helper does not return a role key; `getCurrentUser()` keeps `session.user.role.key`, so a custom role never changes it. The key remains `SUPER_ADMIN`, `HO_USER`, or `PROJECT_MANAGER`.

`getCurrentUser()` additionally returns `systemPermissions` (the raw system permissions) and `personalScopeGrants` (the raw personal grants), as it does today.

### 10.2 Authorization model

`lib/authz.ts` remains the single authorization implementation:

- A matching `DENY` grant for the requested action and scope wins over role permissions, allow grants, and Super Admin status.
- `SUPER_ADMIN` bypasses the scope requirement for other actions but is still subject to a matching deny.
- For non-Super-Admins, a role permission alone is **not** enough to access a matter. A matching `ALLOW` scope grant must exist. The grant may be personal or come from the active custom role.
- Within a matching allow grant, the action is permitted if the system role has the permission **or** the grant's `actions` lists it. This is why a grant can add actions beyond the baseline role.
- `canAny()`, `scopeWhere()`, `projectScopeWhere()`, and `claimTypeScopeWhere()` apply the same model for list filters and pickers.
- `configure` has a special branch: when the system role grants it, `can()` returns true without requiring a scope grant. Custom roles and custom-role grants can never contribute `configure` because the merge filters it, `saveCustomRole` drops it from permission selections, and `customRoleScopeGrantsSchema` rejects it in scope grants.
- Every administration route additionally requires `SUPER_ADMIN` (`canManageUsers`, or the equivalent `role.key` check in the role actions), so a personal grant cannot make a non-Super-Admin an administrator. The generic grant branch in `can()` is otherwise unchanged; this is pre-existing behaviour and this design does not alter it.

### 10.3 Access preview requirements

`AccessPreview` must receive the **merged** `AuthorizationUser` for the target user, not the raw system role plus personal grants. Its required props stay:

```ts
{
  user: AuthorizationUser;
  active: boolean;
  projects: Project[];
  claimTypes: ClaimType[];
}
```

No new preview prop is required: the plan keeps the existing `user`, `active`, `projects`, and `claimTypes` props and updates the explanatory copy. The surrounding account card already shows the custom role/department names and inactive markers.

The preview must state, in visible copy:

- A role permission alone does not grant access to a matter; a matching `ALLOW` scope grant is required. Recommended copy: “Role permissions define actions, but matter access also requires an allow scope grant covering this scope.”
- Matching denies override both role permissions and allow grants.
- An active custom role adds its permissions and scopes; an inactive custom role or department is ignored at sign-in and when matching workflow targets.
- The department is for workflow approval targeting, not matter scope.
- The preview checks one project, claim type, and action; it is not a full enumeration of every scope.

The existing asserted strings remain unchanged: `Denied for this scope.`, `Access unavailable: account inactive.`, and `Add a project and claim type`.

### 10.4 Inactive custom role and department

- At sign-in, `getCurrentUser()` returns `customRoleId: null` when the custom role is inactive and `departmentId: null` when the department is inactive.
- The stored foreign keys are not cleared. Reactivating the record restores the association on the next authenticated request without editing the user.
- Inactive-role permissions and scope grants disappear immediately from the next request's effective access; no session revocation is required because authorization is recomputed from the database on every request.
- Workflow `CUSTOM_ROLE` and `DEPARTMENT` targets compare against the current `customRoleId`/`departmentId`; an inactive association therefore stops matching new approval evaluations. Already-recorded approvals are not rewritten.

### 10.5 Department versus matter scope

The department is deliberately not part of `AuthorizationUser`. It cannot satisfy an allow grant, cannot create a deny, and is ignored by `can()`, `canAny()`, and the scope-where helpers. Its only access-adjacent role is workflow approval targeting:

- `lib/workflow.ts` builds `approvalCandidate` with `departmentId` and `customRoleId`.
- `lib/workflow-config.ts` `targetMatchesUser` matches `DEPARTMENT` targets against `departmentId` and `CUSTOM_ROLE` targets against `customRoleId`.
- The UI must not imply that assigning a department widens matter access.

### 10.6 Personal scope grants

Personal grants remain first-class, user-specific allow/deny grants. They are:

- edited on the People view with add/remove forms;
- not part of the atomic “Manage access” transaction;
- appended before custom-role grants in the effective array;
- audited with the existing `user.scope_grant_created` and `user.scope_grant_deleted` events;
- subject to the same deny precedence and scope matching as custom-role grants.

## 11. Authorization and audit semantics

### 11.1 Page and action gates

- `/admin/users` calls `requireUser()` and then `notFound()` unless `canManageUsers(actor)`. Both tabs share this gate.
- `/admin/roles` performs no gate; it only redirects. A signed-out request follows the 308 to `/admin/users?tab=roles`, where `requireUser()` redirects to `/login`.
- Every Server Action calls `requireConfigurator()` independently and uses `canManageUsers` (Super Admin and `configure`) — including the department/custom-role/system-role-permission actions.
- No action accepts an actor identity, role key, or capability from form data.
- The access preview is rendered only after the page gate; it evaluates the target user's merged access, not the actor's.

### 11.2 Atomic transaction boundary

`updateUserAction` performs one `db.$transaction(async (tx) => { ... })`:

1. Acquire the existing lock over active Super Admin user rows with `SELECT ... FOR UPDATE OF "User"` (the same statement currently in `updateUserAction`).
2. Validate the UUID syntax of `userId`, `roleId`, and any non-empty `customRoleId`/`departmentId` before calling Prisma with them.
3. Load the target user with its current role, and load the next system role.
4. Load and validate the referenced custom role and department when IDs are present.
5. Compute `removesActiveAdmin` exactly as today: target is active and currently `SUPER_ADMIN`, and the save either deactivates it or changes its system role away from `SUPER_ADMIN`.
6. If `removesActiveAdmin`, count other active Super Admins; throw `At least one active Super Admin must remain.` when the count is zero.
7. Update `roleId`, `customRoleId`, `departmentId`, and `isActive` in one `tx.user.update`.
8. If `isActive` is false, `tx.session.deleteMany({ where: { userId } })`.
9. Write audit rows in the same transaction (see 11.4).
10. Return `{ ok: true }`; `submit()` calls `refresh()`. Any thrown `UserFacingError` rolls the transaction back and returns `{ error }` without refreshing.

The last-admin lock and the session deletion must stay inside this transaction. A separate pre-check outside the transaction would race.

### 11.3 Session and activation behaviour

- Deactivation deletes all sessions and records `activeSessionsRevoked: true` in the `user.updated` audit row.
- A role change away from `SUPER_ADMIN` while the account remains active does **not** delete sessions, matching today's behaviour. The next request reloads the role and loses the capability.
- Password reset continues to delete all sessions, set `mustChangePassword = true`, clear lockout state, and write `user.password_reset`.
- An inactive custom role or department does not revoke sessions; the next `getCurrentUser()` call drops the association from effective access.

### 11.4 Audit events

| Action name                | Emitted when                         | Entity           | Payload                                                                                 |
| -------------------------- | ------------------------------------ | ---------------- | --------------------------------------------------------------------------------------- |
| `user.created`             | A user is created                    | `User`           | Existing username/displayName/email/role/isActive/mustChangePassword shape              |
| `user.updated`             | Every successful access save         | `User`           | `before: { role, isActive }`; `after: { role, isActive, activeSessionsRevoked?: true }` |
| `user.context_updated`     | Every successful access save         | `User`           | `before`/`after` with `id`, `customRoleId`, `departmentId`                              |
| `user.password_reset`      | Password reset                       | `User`           | Existing `mustChangePassword`/`activeSessionsRevoked` shape                             |
| `user.scope_grant_created` | A personal grant is added            | `UserScopeGrant` | Existing grant shape                                                                    |
| `user.scope_grant_deleted` | A personal grant is removed          | `UserScopeGrant` | Existing grant shape                                                                    |
| `role.permissions_updated` | System-role permissions are replaced | `Role`           | Before/after action arrays                                                              |
| `config.department_saved`  | Department create/update             | `Department`     | Existing before/after record                                                            |
| `config.custom_role_saved` | Custom-role create/update            | `CustomRole`     | Existing before/after record plus action keys and scope grants                          |

A successful access save writes both `user.updated` and `user.context_updated` in the same transaction, in that order. This preserves the existing `updateUserAction` behaviour of always recording `user.updated` and the existing `assignUserContext` behaviour of always recording `user.context_updated`; when a field group did not change, its before/after values are identical. The extra row is the accepted cost of never losing a save event or changing the established event names. `user.context_updated` is not renamed or merged into `user.updated`, because existing audit filters and history use both names.

### 11.5 Error and write guarantees

- Invalid form input, a missing referenced record, or the last-admin violation writes nothing: the transaction rolls back before any audit row is created.
- A duplicate-key condition on create continues to map to the existing user-facing duplicate message.
- A deleted target or system role continues to map to `That record no longer exists. Refresh and try again.` A missing custom role returns `Select an existing custom role.`; a missing department returns `Select an existing department.`; a malformed UUID returns the matching `Select a user.`, `Select a system role.`, `Select an existing custom role.`, or `Select an existing department.` message.
- The form's entered values survive every error path because no refresh or reset occurs until `{ ok: true }`.

## 12. Risks and mitigations

| Risk                                                                               | Impact                                                                      | Mitigation                                                                                                                                     |
| ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| A permanent 308 may be cached by browsers, so a future target change is sticky     | Users may keep reaching an old target after a later redesign                | Keep the target stable, test the helper, and avoid auth-dependent redirects; use the canonical page as the only owner                          |
| Fragments never reach the server                                                   | An old anchor such as `user-context-heading` cannot be rewritten or aliased | Keep the meaningful IDs `departments-heading` and `roles-heading`; accept that the removed anchor lands at the top of the roles view           |
| Preview merge drifts from sign-in merge again                                      | Administrators grant access based on a misleading preview                   | One pure helper used by both; unit tests for active/inactive custom role, dedupe, and configure filtering                                      |
| `lib/workflow.ts` keeps a separate snapshot merge                                  | Workflow eligibility and preview could diverge on custom-role permissions   | Document the separation; keep the helper pure so workflow can adopt it later; do not silently change workflow semantics in this design         |
| Form values or disclosure state are lost on validation failure                     | Administrators retype assignments and may submit the wrong state            | Reuse `useFormSubmission`; reset only on success; no state-keyed remount; error path does not refresh                                          |
| Concurrent administrators remove the last Super Admin                              | Administration lockout                                                      | The existing `FOR UPDATE` lock and in-transaction count remain; the last-admin test stays                                                      |
| Two audit rows describe one save                                                   | Auditors must correlate rows                                                | Both rows are written in one transaction with the same entity ID and adjacent order; a no-op field group records identical before/after values |
| Deactivating a custom role or department does not revoke sessions                  | A user's open tab may look stale until the next request                     | Effective access is recomputed per request; preview labels inactive associations; document that no session revocation is needed                |
| Sidebar, tests, and documentation still reference `/admin/roles` during the change | Failing tests or misleading docs                                            | Update the exact sidebar assertion and docs in the companion plan; the redirect keeps every old link working meanwhile                         |
| Role/department actions still revalidate `/admin/roles`                            | Stale unified page after editing a role or department                       | Replace with `revalidatePath("/admin/users")` in the moved action module                                                                       |
| Inactive records remain assignable                                                 | Administrators may think the assignment is active                           | Show “(inactive)” in the selects and a clear ignored-at-sign-in note in the preview                                                            |
| Removing `configure` from the Super Admin role can lock the administration UI      | No administrator can reach the page                                         | Pre-existing behaviour of the system-role editor; this design does not add a new lockout guard, and recovery remains a database/seed operation |
| The roles view over-fetches users and masters it no longer needs                   | Slower admin page                                                           | Each view owns its queries; the roles view loads only roles, custom roles, and departments                                                     |

## 13. Verification matrix

This matrix names the evidence and the checks. Task ordering, exact test edits, and execution belong in the companion implementation plan; this design document does not implement or run them.

| Requirement                                                                                                        | Evidence                                                                                                                                                                                                                         | Command or check                                                                                                                                                               |
| ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `/admin/users` is the canonical page; People is default                                                            | New `tests/admin-access.test.ts` for `parseAdminTab`; manual page load                                                                                                                                                           | `npx vitest run --project unit tests/admin-access.test.ts`; open `/admin/users`                                                                                                |
| `?tab=roles` selects the roles view; invalid values fall back to People                                            | Same helper test plus manual navigation                                                                                                                                                                                          | Open `/admin/users?tab=roles`, `/admin/users?tab=people`, `/admin/users?tab=bogus`                                                                                             |
| `/admin/roles` permanently redirects, preserves repeated query keys, forces `tab=roles`, and inherits fragments    | New `tests/admin-access.test.ts` for `legacyRolesRedirectHref`; source assertion that the page uses `permanentRedirect` and awaits `searchParams`; manual 308 inspection                                                         | `curl.exe -sI "http://127.0.0.1:3000/admin/roles?tab=people&foo=1&foo=2"`; browser check `/admin/roles#roles-heading`                                                          |
| Sidebar has exactly one Users & access item                                                                        | Updated `tests/route-navigation.test.ts` exact href list; `tests/dashboard-chrome.test.ts` route assertions                                                                                                                      | `npx vitest run --project unit tests/route-navigation.test.ts tests/dashboard-chrome.test.ts`                                                                                  |
| `departments-heading` and `roles-heading` remain; `user-context-heading` is gone                                   | `tests/admin-user-access-ui.test.ts` source assertion; manual anchor navigation                                                                                                                                                  | `rg -n -e "departments-heading" -e "roles-heading" -e "user-context-heading" app`                                                                                              |
| Atomic save updates system role, custom role, department, and active flag in one transaction                       | `tests/admin-user-access-actions.test.ts`; extended `tests/auth.db.test.ts`; source inspection of the single `$transaction`                                                                                                      | `npx vitest run --project unit tests/admin-user-access-actions.test.ts`; `npm run test:db -- tests/auth.db.test.ts`                                                            |
| Validation failure preserves form values and writes nothing                                                        | Existing `tests/auth.db.test.ts` no-write tests; `tests/admin-user-access-actions.test.ts` missing-reference tests; manual browser error flow                                                                                    | `npx vitest run --project unit tests/admin-user-access-actions.test.ts`; submit an invalid access form and inspect the fields and audit count                                  |
| Last active Super Admin cannot be deactivated or demoted                                                           | `tests/admin-user-access-actions.test.ts`; existing `tests/auth.db.test.ts` “the last active Super Admin cannot be deactivated”                                                                                                  | `npx vitest run --project unit tests/admin-user-access-actions.test.ts`; `npm run test:db -- tests/auth.db.test.ts`                                                            |
| Deactivation revokes sessions                                                                                      | `tests/admin-user-access-actions.test.ts` deactivation test; existing password-reset session test                                                                                                                                | `npx vitest run --project unit tests/admin-user-access-actions.test.ts`; `npm run test:db -- tests/auth.db.test.ts`                                                            |
| Audit names and payloads remain stable                                                                             | `tests/admin-user-access-actions.test.ts`; extended `tests/auth.db.test.ts` counts for `user.updated` and `user.context_updated`; existing reset/grant tests; `tests/admin-role-actions.test.ts` for role/department audit names | `npx vitest run --project unit tests/admin-user-access-actions.test.ts tests/admin-role-actions.test.ts`; `npm run test:db -- tests/auth.db.test.ts`                           |
| Effective merge matches sign-in, including active custom-role permissions, dedupe, configure filtering, and scopes | `tests/authz.test.ts` `mergeEffectiveAccess` tests; extended `tests/access-preview.test.ts`                                                                                                                                      | `npx vitest run --project unit tests/authz.test.ts tests/access-preview.test.ts`                                                                                               |
| Preview explains the ALLOW-scope requirement, denies, department-not-scope, and inactive associations              | `tests/access-preview.test.ts` plus manual copy review                                                                                                                                                                           | `npx vitest run --project unit tests/access-preview.test.ts`; read the rendered preview                                                                                        |
| Personal grants and password reset remain on the People view and separate from the atomic form                     | Existing `tests/auth.db.test.ts` create/reset/grant tests; source inspection                                                                                                                                                     | `npx vitest run --project db tests/auth.db.test.ts`                                                                                                                            |
| Generic User context form/list and `assignUserContext` are removed                                                 | `tests/admin-user-access-ui.test.ts` source assertions                                                                                                                                                                           | `rg -n -e "UserContextForm" -e "assignUserContext" -e "user-context-heading" app components lib` (the UI test intentionally contains the negative-assertion string)            |
| System-role permission editor, custom-role editor, and department form are in the roles view                       | `tests/admin-user-access-ui.test.ts` source assertions; manual page load                                                                                                                                                         | Open `/admin/users?tab=roles` and exercise the available forms                                                                                                                 |
| Authorization is re-checked in every action                                                                        | `tests/admin-user-access-actions.test.ts`, `tests/admin-role-actions.test.ts`; source inspection of both action modules                                                                                                          | `npx vitest run --project unit tests/admin-user-access-actions.test.ts tests/admin-role-actions.test.ts`; `rg -n "requireConfigurator" "app/(workspace)/admin/users"`          |
| No schema, dependency, lockfile, seed, or migration change                                                         | Git diff inspection                                                                                                                                                                                                              | `git diff --stat`; `git status --short`; `git diff --check`; confirm `prisma/schema.prisma`, `prisma/migrations/**`, `package.json`, `package-lock.json` are untouched         |
| Schema remains valid                                                                                               | No migration expected                                                                                                                                                                                                            | `npm run db:validate`                                                                                                                                                          |
| Documentation remains consistent                                                                                   | `tests/terminology-and-layout.test.ts` plus a grep of the four documents; the only `/admin/roles` mentions must be the intentional “old URL redirects here” notes                                                                | `npx vitest run --project unit tests/terminology-and-layout.test.ts`; `rg -n "/admin/roles" README.md docs/user-guides.md docs/workflow-and-audit.md docs/operator-runbook.md` |
| Full regression suite                                                                                              | Unit, DB, build, and formatting                                                                                                                                                                                                  | `npm test`; `npm run test:db -- tests/auth.db.test.ts`; `npm run build`; `npm run format:check`                                                                                |
| Types and lint                                                                                                     | TypeScript and ESLint                                                                                                                                                                                                            | `npm run typecheck`; `npm run lint`                                                                                                                                            |

## 14. Open questions / unresolved ambiguity

None. The following points were resolved during design:

- The canonical route is `/admin/users`; `/admin/roles` is a permanent redirect only.
- The atomic form contains exactly the system role, custom role, department, and active flag. Personal grants and password reset stay separate.
- The old `user-context-heading` anchor is intentionally not preserved; `departments-heading` and `roles-heading` are.
- Empty context fields clear the association; absent fields are treated as empty.
- An invalid `tab` value renders People without a redirect.
- A successful access save writes both `user.updated` and `user.context_updated` in one transaction, using the existing names.
- No schema, dependency, lockfile, seed, or migration change is part of this design.

---

This specification defines behaviour and boundaries. Implementation sequencing, exact test edits, and command execution belong in the companion plan, not in this document.
