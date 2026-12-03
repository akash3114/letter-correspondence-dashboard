import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const source = (relative: string) =>
  readFileSync(
    fileURLToPath(new URL(`../${relative}`, import.meta.url)),
    "utf8",
  );

describe("visible terminology", () => {
  it("labels the uploaded-files tab Attachments and letters tab Documents", () => {
    const detail = source("app/(workspace)/claims/[id]/page.tsx");
    expect(detail).toContain('{ key: "correspondence", label: "Documents" }');
    expect(detail).toContain('{ key: "documents", label: "Attachments" }');
    expect(detail).toContain("Attachments ({documents.length})");
    expect(detail).not.toContain('label: "Correspondence"');
  });

  it("keeps Prisma, internal and audit identifiers unchanged", () => {
    const detail = source("app/(workspace)/claims/[id]/page.tsx");
    const actions = source("app/(workspace)/claims/actions.ts");
    expect(detail).toContain('key: "correspondence"');
    expect(detail).toContain('key: "documents"');
    expect(detail).toContain("function CorrespondenceTable");
    expect(detail).toContain("function DocumentsTab");
    expect(actions).toContain('action: "correspondence.create"');
    expect(actions).toContain("referencedCorrespondenceIds");
  });

  it("describes the scope-grant form as personal", () => {
    const forms = source("app/(workspace)/admin/users/forms.tsx");
    expect(forms).toContain("Personal scope grants apply only to this user.");
    expect(forms).toContain("effective role permissions");
    expect(forms.replace(/\s+/g, " ")).toContain(
      "A matching deny overrides allows for the selected actions.",
    );
  });

  it("points roles and departments at the unified users page", () => {
    const guide = source("docs/user-guides.md");
    const readme = source("README.md");
    expect(guide).toContain("/admin/users?tab=roles");
    expect(guide).not.toContain("(`/admin/roles`)");
    expect(readme).toContain("/admin/users?tab=roles");
    expect(readme).not.toContain(
      "custom roles and departments are at `/admin/roles`",
    );
  });

  it("updates stale navigation guidance in the user guide", () => {
    const guide = source("docs/user-guides.md");
    expect(guide).not.toContain("**Correspondence** (`/correspondence`)");
    expect(guide).not.toContain("**Claims** (`/claims`)");
    expect(guide).toContain("**Claims** destination (`/dashboard`)");
    expect(guide).toContain("Attachments tab");
  });
});

describe("non-sticky dashboard chrome", () => {
  it("keeps the dashboard toolbar and filter rail static", () => {
    for (const file of [
      "app/(workspace)/dashboard/page.tsx",
      "components/dashboard/dashboard-filters.tsx",
    ]) {
      const text = source(file);
      // The word appears only in an explanatory comment, never in a class.
      expect(text).not.toMatch(/className="[^"]*\bsticky\b/);
      expect(text).not.toMatch(/className="[^"]*\bfixed\b/);
      expect(text).not.toMatch(/sticky top|fixed top/);
    }
  });

  it("allows only the application sidebar to stay sticky on wide screens", () => {
    const sidebar = source("components/app-sidebar.tsx");
    expect(sidebar).toContain("lg:sticky lg:top-0");
  });

  it("keeps an accessible native GET filter form and always-visible rail", () => {
    const form = source("components/dashboard/dashboard-filters.tsx");
    const dashboard = source("app/(workspace)/dashboard/page.tsx");
    expect(form).toContain('action="/dashboard"');
    expect(form).toContain('method="get"');
    expect(form).toContain("name={DASHBOARD_QUERY_KEYS[fieldKey]}");
    expect(form).toContain('type="checkbox"');
    expect(form).toContain("Remove filter: ${label}");
    expect(form).not.toContain("key={searchParams.toString()}");
    // The rail is visible at every width so no approved filter sits behind an
    // "Advanced" disclosure.
    expect(dashboard).toContain('aria-label="Dashboard filters"');
    expect(dashboard).toContain(
      "lg:grid-cols-[minmax(11rem,12rem)_minmax(0,1fr)]",
    );
    expect(dashboard).not.toContain("lg:hidden");
    expect(form).toContain("<summary");
    expect(dashboard).toContain('role="img"');
  });
});
