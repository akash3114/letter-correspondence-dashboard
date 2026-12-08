import { describe, expect, it } from "vitest";
import {
  ADMIN_TABS,
  SYSTEM_ROLE_LABELS,
  adminUsersHref,
  legacyRolesRedirectHref,
  parseAdminTab,
} from "@/lib/admin-access";

describe("admin access navigation", () => {
  it("defaults to People and accepts only the roles tab explicitly", () => {
    expect(ADMIN_TABS).toEqual(["people", "roles"]);
    expect(parseAdminTab(undefined)).toBe("people");
    expect(parseAdminTab("people")).toBe("people");
    expect(parseAdminTab("unknown")).toBe("people");
    expect(parseAdminTab("roles")).toBe("roles");
    expect(parseAdminTab(["roles", "people"])).toBe("roles");
  });

  it("builds canonical tab links", () => {
    expect(adminUsersHref("people")).toBe("/admin/users");
    expect(adminUsersHref("roles")).toBe("/admin/users?tab=roles");
  });

  it("redirects /admin/roles to the roles tab and preserves query params", () => {
    expect(legacyRolesRedirectHref({})).toBe("/admin/users?tab=roles");
    expect(
      legacyRolesRedirectHref({
        q: "legal",
        tab: "people",
        page: ["1", "2"],
      }),
    ).toBe("/admin/users?q=legal&page=1&page=2&tab=roles");
    expect(legacyRolesRedirectHref({ q: "legal fees" })).toBe(
      "/admin/users?q=legal+fees&tab=roles",
    );
    expect(legacyRolesRedirectHref({ blank: "", none: [], tab: "roles" })).toBe(
      "/admin/users?tab=roles",
    );
  });

  it("keeps the existing system role labels", () => {
    expect(SYSTEM_ROLE_LABELS).toEqual({
      SUPER_ADMIN: "Super Admin",
      HO_USER: "HO User",
      PROJECT_MANAGER: "Project Manager",
    });
  });
});
