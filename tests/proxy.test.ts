import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { SESSION_COOKIE_NAME } from "@/lib/auth/constants";
import { config, proxy } from "../proxy";

const SESSION_ID = "00000000-0000-4000-8000-000000000001";

const PROTECTED_PATHS = [
  "/dashboard",
  "/claims",
  "/claims/new",
  "/matters/123",
  "/register",
  "/correspondence",
  "/admin/masters",
  "/change-password",
];

describe("workspace routing", () => {
  it.each(PROTECTED_PATHS)(
    "redirects unauthenticated requests for %s to sign-in",
    (path) => {
      const response = proxy(new NextRequest(`http://localhost:3000${path}`));
      expect(response.status).toBe(307);
      expect(response.headers.get("location")).toBe(
        "http://localhost:3000/login",
      );
    },
  );

  it.each(PROTECTED_PATHS)(
    "lets a request with a session cookie through on %s without a redirect",
    (path) => {
      const request = new NextRequest(`http://localhost:3000${path}`, {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${SESSION_ID}` },
      });
      const response = proxy(request);
      expect(response.status).toBe(200);
      expect(response.headers.get("location")).toBeNull();
      expect(response.cookies.get(SESSION_COOKIE_NAME)?.value).toBe(SESSION_ID);
    },
  );

  it.each([
    "forged-cookie-value",
    "not.a.signed.token",
    "00000000-0000-4000-8000-000000000099",
  ])(
    "treats %s as presence only and never authorizes on the proxy",
    (cookieValue) => {
      const request = new NextRequest("http://localhost:3000/dashboard", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieValue}` },
      });
      const response = proxy(request);
      expect(response.status).toBe(200);
      expect(response.headers.get("location")).toBeNull();
      expect(response.cookies.get(SESSION_COOKIE_NAME)?.value).toBe(
        cookieValue,
      );
    },
  );

  it("excludes Better Auth endpoint probes from the proxy matcher", () => {
    const matcher = new RegExp(`^${config.matcher[0]}$`);

    expect(matcher.test("/api/auth/sign-up/email")).toBe(false);
    expect(matcher.test("/api/auth/sign-in/username")).toBe(false);
    expect(matcher.test("/api/auth/get-session")).toBe(false);
    expect(matcher.test("/dashboard")).toBe(true);
  });
});
