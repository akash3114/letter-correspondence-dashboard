import type { NextConfig } from "next";

/**
 * App Router pages and RSC payloads rely on inline scripts/styles, so the
 * delivered policy allows 'unsafe-inline' instead of per-request nonces.
 * A nonce-based strict CSP remains a future hardening item; see docs/hardening.md.
 */
function contentSecurityPolicy(): string {
  const isDev = process.env.NODE_ENV === "development";

  return [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    // Avoid upgrading plain-HTTP local development to HTTPS.
    ...(isDev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");
}

const nextConfig: NextConfig = {
  output: "standalone",
  cacheComponents: true,
  partialPrefetching: true,
  experimental: {
    serverActions: {
      // Letters are uploaded through Server Actions: 25 MB of files plus form overhead.
      bodySizeLimit: "26mb",
    },
    // proxy.ts makes Next clone request bodies for proxy and route handlers.
    // The default 10 MB buffer silently truncates large uploads, so keep this
    // aligned with the Server Action and Caddy body limits.
    proxyClientMaxBodySize: "26mb",
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    const headers: { key: string; value: string }[] = [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "DENY" },
      {
        key: "Referrer-Policy",
        value: "strict-origin-when-cross-origin",
      },
      {
        key: "Permissions-Policy",
        value: "camera=(), microphone=(), geolocation=()",
      },
      { key: "Content-Security-Policy", value: contentSecurityPolicy() },
    ];

    // Only ask browsers to require HTTPS when the server itself is a production
    // deployment; local/test runs are plain HTTP.
    if (process.env.NODE_ENV === "production") {
      headers.push({
        key: "Strict-Transport-Security",
        value: "max-age=63072000; includeSubDomains; preload",
      });
    }

    return [{ source: "/:path*", headers }];
  },
};

export default nextConfig;
