# Unified Create-User Project Access Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let administrators assign a role preset, custom role, department, and multiple project scopes while creating a local or Microsoft Entra user in `/admin/users`.

**Architecture:** Extend the existing People view's two create forms and `createUserAction`/`addEntraUserAction` so account identity, role context, and personal project ALLOW grants are saved in the same Prisma transaction. Reuse existing role merge and scope-grant semantics; do not add per-user permission overrides or a separate assignment page.

**Tech Stack:** Next.js 16.4.6 App Router, React 19.3, TypeScript 5, Prisma 7.10.1, Vitest 5.1.

**Spec:** `docs/superpowers/specs/2026-12-03-unified-user-access-design.md`

**Approved behavior:** Role responsibilities come from the chosen system/custom role. Project assignments are selected in the create form and stored as personal project-scoped ALLOW grants. No per-user permission checkboxes are added.

## Global Constraints

- One submission creates account and access assignments; partial user creation is not allowed.
- System role, custom role, and department selections remain optional or required according to existing form rules.
- Project scopes must be active project IDs; entity/project mismatches are rejected.
- A personal project grant uses effect `ALLOW`; it may not add permissions beyond existing role/custom-role permissions.
- Existing password policy, Entra identity validation, audit events, and account refresh behavior remain unchanged.
- Do not modify `prisma/schema.prisma`, migrations, dependencies, or lockfiles.

## Review Focus

- **Duplicate project selections:** deduplicate project IDs and create at most one grant per project.
- **Malformed or stale IDs:** reject unknown custom-role, department, or project IDs before writes.
- **Entity/project mismatch:** reject a project scope that is inconsistent with its optional entity selection.
- **Atomic failure:** a bad project or role must leave no new User or credential account.
- **Role responsibility accuracy:** preview effective access must show role/custom-role permissions plus personal project allows.

---

### Task 1: Add create-form project and role-context controls

**Files:**

- Modify: `app/(workspace)/admin/users/people-section.tsx`
- Modify: `tests/admin-user-access-ui.test.ts`

**Interfaces:**

- Consumes: `roles`, `customRoles`, `departments`, `projects` already queried and available in `PeopleSection`.
- Produces: local and Entra forms with `customRoleId`, `departmentId`, and repeated `projectIds` fields.

- [ ] **Step 1: Add a source-level UI test for both create forms.**
      Assert the local and Entra forms contain `name="customRoleId"`, `name="departmentId"`, and `name="projectIds"`; assert no per-user `name="actions"` control is added to create forms.
- [ ] **Step 2: Run the focused UI test and verify it fails.**
      Run: `npx vitest run --project unit tests/admin-user-access-ui.test.ts`
- [ ] **Step 3: Add reusable multi-project controls to both create forms.**
      Render active custom roles, departments, and projects in `<select>` controls. Use a multi-select or checkbox list with a clear label; submit selected project IDs under `projectIds`.
- [ ] **Step 4: Add explanatory copy.**
      State that responsibilities come from the selected role and custom role, while project selections assign which projects the user can access.
- [ ] **Step 5: Run the focused UI test and verify it passes.**
      Run: `npx vitest run --project unit tests/admin-user-access-ui.test.ts`

### Task 2: Persist local creation with role context and project grants atomically

**Files:**

- Modify: `app/(workspace)/admin/users/actions.ts`
- Modify: `tests/admin-user-access-actions.test.ts`

**Interfaces:**

- Consumes: FormData fields `roleId`, `customRoleId`, `departmentId`, and repeated `projectIds`.
- Produces: `createUserAction` saves `User` and its `UserScopeGrant[]` in one transaction.
- Audit: keep `user.created`; add one `user.scope_grant_created` audit row per created project grant.

- [ ] **Step 1: Add failing action tests for valid and invalid local creation.**
      Add tests covering: two project IDs create two ALLOW grants, duplicate project IDs create one grant, missing custom role/department/project rejects without writes, and malformed project IDs reject.
- [ ] **Step 2: Run the focused action test and verify it fails.**
      Run: `npx vitest run --project unit tests/admin-user-access-actions.test.ts`
- [ ] **Step 3: Extend `createUserAction` validation and transaction.**
      Validate system role UUID, custom role and department IDs, and project IDs; validate active referenced records; deduplicate projects; set `customRoleId` and `departmentId`; create each project grant with `effect: "ALLOW"` and `actions: []`.
- [ ] **Step 4: Write project-grant audit rows inside the same transaction.**
      For each grant, call `logAudit` with `action: "user.scope_grant_created"`, `entityType: "UserScopeGrant"`, and `after.userId/projectId/effect/actions`.
- [ ] **Step 5: Run the focused action test and verify it passes.**
      Run: `npx vitest run --project unit tests/admin-user-access-actions.test.ts`

### Task 3: Persist Entra creation with the same assignments

**Files:**

- Modify: `app/(workspace)/admin/users/actions.ts`
- Modify: `tests/admin-user-access-actions.test.ts`
- Modify: `tests/entra-admin-ui.test.ts`

**Interfaces:**

- Consumes: `provisionEntraUser` input plus `customRoleId`, `departmentId`, and repeated `projectIds`.
- Produces: the Entra user and project grants created atomically.

- [ ] **Step 1: Add failing tests for Entra assignment fields and project grants.**
      Assert `provisionEntraUser` receives or applies custom role, department, and project IDs as implemented by the existing transaction boundary.
- [ ] **Step 2: Run the focused tests and verify they fail.**
      Run: `npx vitest run --project unit tests/admin-user-access-actions.test.ts tests/entra-admin-ui.test.ts`
- [ ] **Step 3: Extend `addEntraUserAction` and the Entra provisioning transaction.**
      Reuse the same validation/deduplication approach and create personal project ALLOW grants after the Entra user is provisioned, all in the same transaction.
- [ ] **Step 4: Run the focused tests and verify they pass.**
      Run: `npx vitest run --project unit tests/admin-user-access-actions.test.ts tests/entra-admin-ui.test.ts`

### Task 4: Update directory copy and verification coverage

**Files:**

- Modify: `app/(workspace)/admin/users/people-section.tsx`
- Modify: `tests/admin-user-access-ui.test.ts`
- Modify: `docs/user-guides.md`
- Modify: `docs/operator-runbook.md`

- [ ] **Step 1: Update source-level copy tests.**
      Assert the create form explains role responsibilities and project assignment, and the account directory still links to Manage access for later edits.
- [ ] **Step 2: Update UI copy and documentation.**
      Use “Project assignments” and state that role responsibilities are inherited from the system/custom role.
- [ ] **Step 3: Run focused tests and repository checks.**
      Run: `npx vitest run --project unit tests/admin-user-access-ui.test.ts tests/admin-user-access-actions.test.ts tests/entra-admin-ui.test.ts`

### Task 5: Final verification

**Files:**

- Verify changes; no schema or dependency files.

- [ ] **Step 1: Run formatting and static verification.**
      Run: `npm run format:check && npm run lint && npm run typecheck`
- [ ] **Step 2: Run unit tests and DB validation.**
      Run: `npm test && npm run db:validate`
- [ ] **Step 3: Run build and browser verification.**
      Run: `npm run build`; start `npm run dev`; verify local and Entra create forms, multi-project selection, successful save, reload persistence, and effective project scope.
- [ ] **Step 4: Verify a failed invalid-project submission creates no user or grant.**
      In the browser or focused test, submit a stale/invalid project selection and confirm the form retains its inputs and no account appears in the directory.
