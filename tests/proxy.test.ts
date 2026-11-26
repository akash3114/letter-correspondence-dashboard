import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "../proxy";

describe("workspace routing", () => {
  it.each([
    "/dashboard",
    "/claims",
    "/claims/new",
    "/matters/123",
    "/register",
    "/correspondence",
    "/admin/masters",
  ])("redirects unauthenticated requests for %s to sign-in", (path) => {
    const response = proxy(new NextRequest(`http://localhost:3000${path}`));
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "http://localhost:3000/login",
    );
  });
});
