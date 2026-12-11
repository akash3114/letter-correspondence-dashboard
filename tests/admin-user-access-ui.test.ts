import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const source = (relative: string) =>
  readFileSync(
    fileURLToPath(new URL(`../${relative}`, import.meta.url)),
    "utf8",
  );

describe("unified user access views", () => {
  it("moves custom roles and departments into the roles view without User context", () => {
    const roles = source("app/(workspace)/admin/users/roles-section.tsx");
    expect(roles).toContain("departments-heading");
    expect(roles).toContain("roles-heading");
    expect(roles).toContain("system-roles-heading");
    expect(roles).not.toContain("User context");

    const roleForms = source("components/roles/role-forms.tsx");
    expect(roleForms).not.toContain("UserContextForm");
    expect(roleForms).not.toContain("assignUserContext");
    // Forms rendered more than once (new + per-role edit) need unique ids.
    expect(roleForms).toContain("id={`dept-name-${idSuffix}`}");
    expect(roleForms).toContain("id={`role-key-${idSuffix}`}");
  });

  it("renders the People view from its own section", () => {
    const people = source("app/(workspace)/admin/users/people-section.tsx");
    expect(people).toContain("Create user");
    expect(people).toContain("AccessPreview");
    expect(people).toContain("ScopeGrantForm");
  });

  it("shows summary counts and a prominent search and filter bar", () => {
    const people = source("app/(workspace)/admin/users/people-section.tsx");
    for (const label of [
      "Total people",
      "Super Admins",
      "HO users",
      "Project managers",
    ]) {
      expect(people).toContain(label);
    }
    expect(people).toContain('role="search"');
    expect(people).toContain('name="q"');
    expect(people).toContain('name="role"');
    expect(people).toContain('name="status"');
    expect(people).toContain("Apply filters");
    expect(people).toContain("Clear filters");
  });

  it("renders a scannable table and mobile cards with the same fields", () => {
    const people = source("app/(workspace)/admin/users/people-section.tsx");
    expect(people).toContain("<table");
    for (const label of [
      "Person",
      "Email and login",
      "Role",
      "Project scope",
      "Account status",
      "First sign-in",
      "Actions",
    ]) {
      expect(people).toContain(label);
    }
    expect(people).toContain("All projects");
    expect(people).toContain("No projects assigned");
    expect(people).toContain("hidden overflow-hidden xl:block");
    expect(people).toContain("xl:hidden");
    expect(people).toContain("Manage");
  });

  it("explains empty results and gives a way back", () => {
    const people = source("app/(workspace)/admin/users/people-section.tsx");
    const helper = source("lib/admin-users.ts");
    expect(people).toContain("adminEmptyState(hasAnyPeople)");
    expect(helper).toContain("No people match these filters.");
    expect(helper).toContain("No accounts yet.");
    expect(helper).toContain("Clear filters");
  });

  it("combines system role, custom role, department and active in one Manage access form", () => {
    const people = source("app/(workspace)/admin/users/people-section.tsx");
    expect(people).toContain("Manage access");
    expect(people).toContain("action={updateUserAction}");
    expect(people).toContain('name="roleId"');
    expect(people).toContain('name="customRoleId"');
    expect(people).toContain('name="departmentId"');
    expect(people).toContain('name="isActive"');
    expect(people).toContain('submitLabel="Save access"');
  });

  it("assigns role context and multiple projects from both create forms", () => {
    const people = source("app/(workspace)/admin/users/people-section.tsx");
    const localStart = people.indexOf("action={createUserAction}");
    const entraStart = people.indexOf("action={addEntraUserAction}");
    const directoryStart = people.indexOf('id="people-directory"');
    const controlsStart = people.indexOf("function CreateAccessFields");
    const controlsEnd = people.indexOf("function StatusBadge");
    expect(localStart).toBeGreaterThan(-1);
    expect(entraStart).toBeGreaterThan(localStart);
    expect(directoryStart).toBeGreaterThan(entraStart);
    expect(controlsStart).toBeGreaterThan(-1);
    expect(controlsEnd).toBeGreaterThan(controlsStart);

    const controls = people.slice(controlsStart, controlsEnd);
    for (const field of ['name="customRoleId"', 'name="departmentId"']) {
      expect(controls).toContain(field);
    }
    expect(controls).toContain("<ProjectAssignmentPicker");
    expect(controls).toContain("Project assignments");
    expect(controls).toContain("Role responsibilities");
    // Native projectIds checkboxes stay in the shared client picker.
    expect(source("app/(workspace)/admin/users/forms.tsx")).toContain(
      'name="projectIds"',
    );
    // Create forms must not add per-user permission checkboxes.
    expect(controls).not.toContain('name="actions"');

    for (const form of [
      people.slice(localStart, entraStart),
      people.slice(entraStart, directoryStart),
    ]) {
      expect(form).toContain("<CreateAccessFields");
      expect(form).not.toContain('name="actions"');
    }
  });
});
