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
  });

  it("renders the People view from its own section", () => {
    const people = source("app/(workspace)/admin/users/people-section.tsx");
    expect(people).toContain("Create user");
    expect(people).toContain("AccessPreview");
    expect(people).toContain("ScopeGrantForm");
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
});
