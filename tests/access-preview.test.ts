import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { AccessPreview } from "@/app/(workspace)/admin/users/access-preview";
import { mergeEffectiveAccess, type AuthorizationUser } from "@/lib/authz";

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

test("preview explains that role permissions need a matching allow scope", () => {
  const markup = renderToStaticMarkup(createElement(AccessPreview, props));
  expect(markup).toContain(
    "matter access also requires an allow scope grant covering this scope",
  );
  expect(markup).toContain(
    "An active custom role adds its permissions and scopes; an inactive custom role or department is ignored at sign-in and when matching workflow targets.",
  );
  expect(markup).toContain(
    "Department is used for approval targeting, not matter access.",
  );
  expect(markup).toContain(
    "This preview checks one project, claim type, and action.",
  );
});

test("preview applies a custom-role deny merged by the shared helper", () => {
  const effective = mergeEffectiveAccess({
    rolePermissions: [{ action: "view" }],
    personalScopeGrants: [
      {
        effect: "ALLOW",
        entityId: null,
        projectId: null,
        claimTypeId: null,
        actions: ["view"],
      },
    ],
    customRole: {
      id: "custom-role",
      isActive: true,
      permissions: [],
      scopeGrants: [
        {
          effect: "DENY",
          entityId: "entity",
          projectId: "project",
          claimTypeId: "claim",
          actions: ["view"],
        },
      ],
    },
  });
  const merged: AuthorizationUser = {
    role: { key: "HO_USER", permissions: effective.permissions },
    scopeGrants: effective.scopeGrants,
  };
  expect(
    renderToStaticMarkup(
      createElement(AccessPreview, { ...props, user: merged }),
    ),
  ).toContain("Denied for this scope.");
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
