import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { AccessPreview } from "@/app/(workspace)/admin/users/access-preview";
import type { AuthorizationUser } from "@/lib/authz";

const user: AuthorizationUser = {
  role: { key: "HO_USER", permissions: [{ action: "view" }] },
  scopeGrants: [
    {
      effect: "ALLOW",
      entityId: null,
      projectId: null,
      claimTypeId: null,
      actions: ["view"],
    },
    {
      effect: "DENY",
      entityId: "entity",
      projectId: "project",
      claimTypeId: "claim",
      actions: ["view"],
    },
  ],
};
const props = {
  user,
  active: true,
  projects: [
    {
      id: "project",
      entityId: "entity",
      code: "P",
      name: "Project",
      isActive: true,
    },
  ],
  claimTypes: [{ id: "claim", code: "C", name: "Claim", isActive: true }],
};

test("preview applies a scoped deny to the selected action", () => {
  expect(renderToStaticMarkup(createElement(AccessPreview, props))).toContain(
    "Denied for this scope.",
  );
});

test("preview reports inactive accounts and missing masters", () => {
  expect(
    renderToStaticMarkup(
      createElement(AccessPreview, { ...props, active: false }),
    ),
  ).toContain("Access unavailable: account inactive.");
  expect(
    renderToStaticMarkup(
      createElement(AccessPreview, { ...props, claimTypes: [] }),
    ),
  ).toContain("Add a project and claim type");
});
