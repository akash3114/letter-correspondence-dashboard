import { afterEach, describe, expect, it, vi } from "vitest";

import nextConfig from "../next.config";

async function securityHeaders(): Promise<Map<string, string>> {
  const rules = await nextConfig.headers?.();
  if (!rules?.length) {
    throw new Error("next.config.ts must define headers()");
  }
  return new Map(
    rules[0].headers.map(({ key, value }) => [key.toLowerCase(), value]),
  );
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("next.config.ts security headers", () => {
  it("applies the baseline hardening headers to every path", async () => {
    const rules = await nextConfig.headers?.();

    expect(rules).toHaveLength(1);
    expect(rules?.[0].source).toBe("/:path*");

    const headers = await securityHeaders();
    expect(headers.get("x-content-type-options")).toBe("nosniff");
    expect(headers.get("x-frame-options")).toBe("DENY");
    expect(headers.get("referrer-policy")).toBe(
      "strict-origin-when-cross-origin",
    );
    expect(headers.get("permissions-policy")).toBe(
      "camera=(), microphone=(), geolocation=()",
    );
  });

  it("allows self and inline scripts/styles in the CSP for RSC", async () => {
    const csp = (await securityHeaders()).get("content-security-policy");

    expect(csp).toBeDefined();
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self' 'unsafe-inline'");
    expect(csp).toContain("style-src 'self' 'unsafe-inline'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
  });

  it("omits HSTS outside production", async () => {
    vi.stubEnv("NODE_ENV", "development");
    expect((await securityHeaders()).has("strict-transport-security")).toBe(
      false,
    );

    vi.stubEnv("NODE_ENV", "test");
    expect((await securityHeaders()).has("strict-transport-security")).toBe(
      false,
    );
  });

  it("adds HSTS only in production", async () => {
    vi.stubEnv("NODE_ENV", "production");

    expect((await securityHeaders()).get("strict-transport-security")).toBe(
      "max-age=63072000; includeSubDomains; preload",
    );
  });
});
