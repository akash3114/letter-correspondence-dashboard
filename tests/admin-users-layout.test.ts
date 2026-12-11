import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const source = (relative: string) =>
  readFileSync(
    fileURLToPath(new URL(`../${relative}`, import.meta.url)),
    "utf8",
  );

const page = source("app/(workspace)/admin/users/page.tsx");
const people = source("app/(workspace)/admin/users/people-section.tsx");
const forms = source("app/(workspace)/admin/users/forms.tsx");
const workspaceLayout = source("app/(workspace)/layout.tsx");

function selectBlock(text: string, id: string) {
  const idIndex = text.indexOf(`id="${id}"`);
  expect(idIndex, `select #${id}`).toBeGreaterThan(-1);
  const start = text.lastIndexOf("<select", idIndex);
  const end = text.indexOf("</select>", idIndex);
  return text.slice(start, end + "</select>".length);
}

describe("admin users full-screen layout", () => {
  it("stretches the page shell while keeping the workspace mobile padding", () => {
    expect(page).toContain("mx-auto w-full max-w-[1600px] space-y-6");
    expect(page).not.toContain("max-w-6xl");
    // Wide shells rely on the workspace main for responsive horizontal padding.
    expect(workspaceLayout).toContain("px-4 py-6 sm:px-6 sm:py-8 lg:px-8");
    expect(workspaceLayout).toContain("max-w-[1500px]");
  });

  it("shows the table only at xl and the cards below xl", () => {
    expect(people).toContain("<table");
    expect(people).toContain("hidden overflow-hidden xl:block");
    expect(people).toContain("xl:hidden");
    expect(people).not.toContain("hidden overflow-hidden md:block");
    expect(people).not.toContain("md:hidden");
  });

  it("keeps Manage access in one column until 2xl", () => {
    expect(people).toContain(
      "mt-5 grid gap-6 2xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]",
    );
    expect(people).not.toContain("mt-5 grid gap-6 xl:grid-cols");
  });

  it("stacks the people filter controls until xl instead of crowding labels", () => {
    expect(people).toContain("p-4 xl:grid-cols-[minmax(0,2fr)");
    expect(people).not.toContain("p-4 lg:grid-cols-[minmax(0,2fr)");
  });
});

describe("admin user creation defaults", () => {
  it("requires an explicit system role in both create forms", () => {
    for (const id of ["create-user-role", "add-entra-role"]) {
      const block = selectBlock(people, id);
      const compact = block.replace(/\s+/g, " ");
      expect(compact).toContain("required");
      expect(compact).toContain('defaultValue=""');
      expect(compact).toContain(
        '<option disabled value=""> Select a system role </option>',
      );
      // The placeholder must be the first option, before any role is listed.
      expect(compact.indexOf("Select a system role")).toBeLessThan(
        compact.indexOf("{roles.map"),
      );
    }
  });

  it("never preselected Super Admin in the create forms", () => {
    for (const marker of [
      "action={createUserAction}",
      "action={addEntraUserAction}",
    ]) {
      const start = people.indexOf(marker);
      const nextSection = people.indexOf("<section", start + marker.length);
      const form = people.slice(
        start,
        nextSection === -1 ? people.length : nextSection,
      );
      expect(form).toContain("Select a system role");
      expect(form).not.toContain("defaultValue={roles");
      expect(form).not.toContain("defaultValue={role");
    }
  });
});

describe("project assignment usability", () => {
  it("uses a scrollable active-project grid with native FormData checkboxes", () => {
    expect(forms).toContain('name="projectIds"');
    expect(forms).toContain('type="checkbox"');
    expect(forms).toContain("max-h-56");
    expect(forms).toContain("overflow-y-auto");
  });

  it("offers a compact project search and a live selected count", () => {
    const pickerStart = forms.indexOf(
      "export function ProjectAssignmentPicker",
    );
    expect(pickerStart).toBeGreaterThan(-1);
    const picker = forms.slice(pickerStart);

    expect(picker).toContain('type="search"');
    expect(picker).toContain("placeholder=");
    expect(picker).toContain('aria-live="polite"');
    expect(picker).toContain("projects selected");
    // The search box must not submit an extra field with the grant data.
    expect(picker).not.toContain('name="projectSearch"');
  });

  it("prevents Enter in the project search from submitting the create form", () => {
    const picker = forms.slice(
      forms.indexOf("export function ProjectAssignmentPicker"),
    );
    expect(picker).toContain("onKeyDown");
    expect(picker).toContain('event.key === "Enter"');
    expect(picker).toContain("event.preventDefault()");
  });

  it("keeps the project search compact and exposes selected projects to AT", () => {
    const picker = forms.slice(
      forms.indexOf("export function ProjectAssignmentPicker"),
    );
    expect(picker).toContain("max-w-xs");
    expect(picker).toContain("sr-only");
    expect(picker).toContain("Selected projects");
    expect(picker).toContain("aria-describedby");
  });

  it("renders the picker from both create access field sets", () => {
    expect(people).toContain("<ProjectAssignmentPicker");
    expect(people).toContain("projects={activeProjects}");
  });
});
