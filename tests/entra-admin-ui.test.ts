import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const people = readFileSync(
  join(
    process.cwd(),
    "app",
    "(workspace)",
    "admin",
    "users",
    "people-section.tsx",
  ),
  "utf8",
);
const actions = readFileSync(
  join(process.cwd(), "app", "(workspace)", "admin", "users", "actions.ts"),
  "utf8",
);
const forms = readFileSync(
  join(process.cwd(), "app", "(workspace)", "admin", "users", "forms.tsx"),
  "utf8",
);

describe("admin Entra lifecycle UI", () => {
  it("offers Entra provisioning, filtering and source badges", () => {
    expect(people).toContain("Add a Microsoft Entra user");
    expect(people).toContain("addEntraUserAction");
    expect(people).toContain("AuthSourceBadge");
    expect(people).toContain('name="authSource"');
    expect(people).toContain("Local exception");
    expect(people).toContain("exceptionJustification");
    expect(people).toContain('name="customRoleId"');
    expect(people).toContain('name="departmentId"');
    expect(people).toContain("<ProjectAssignmentPicker");
    expect(forms).toContain('name="projectIds"');
    expect(people).toContain("Project assignments");
    expect(people).toContain("Role responsibilities");
  });

  it("offers relink and conversion, but hides password reset for Entra users", () => {
    expect(people).toContain("relinkEntraUserAction");
    expect(people).toContain("convertUserToEntraAction");
    expect(people).toContain("convertUserToLocalAction");
    expect(people).toContain('selected.authSource === "LOCAL"');
    expect(people).toContain("no local password");
  });

  it("rejects a local password reset server-side for Entra users", () => {
    expect(actions).toContain('user.authSource === "ENTRA"');
    expect(actions).toContain("no local password to reset");
  });
});
