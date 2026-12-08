import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import nextConfig from "../next.config";
import { MAX_TOTAL_UPLOAD_BYTES } from "../lib/validation/files";

function readRepoFile(relativePath: string): string {
  return readFileSync(new URL(`../${relativePath}`, import.meta.url), "utf8");
}

function mustMatch(value: RegExpMatchArray | null, label: string) {
  if (!value) throw new Error(`Missing ${label}`);
  return value;
}

function parseCaddySize(value: string): number {
  const match = mustMatch(
    /^(\d+(?:\.\d+)?)\s*(B|KB|MB|GB|KiB|MiB|GiB)$/i.exec(value),
    `Caddy size ${value}`,
  );
  const factors = {
    b: 1,
    kb: 1_000,
    mb: 1_000 ** 2,
    gb: 1_000 ** 3,
    kib: 1_024,
    mib: 1_024 ** 2,
    gib: 1_024 ** 3,
  } as const;
  return (
    Number(match[1]) * factors[match[2].toLowerCase() as keyof typeof factors]
  );
}

function parseNextSize(value: string): number {
  const match = mustMatch(
    /^(\d+(?:\.\d+)?)(b|kb|mb|gb)$/i.exec(value),
    `Next.js size ${value}`,
  );
  const factors = {
    b: 1,
    kb: 1_024,
    mb: 1_024 ** 2,
    gb: 1_024 ** 3,
  } as const;
  return (
    Number(match[1]) * factors[match[2].toLowerCase() as keyof typeof factors]
  );
}

function caddyDefaultCap(caddyfile: string): number {
  return parseCaddySize(
    mustMatch(
      /max_size \{\$MAX_REQUEST_BODY_SIZE:([^}]+)\}/.exec(caddyfile),
      "Caddy max_size default",
    )[1],
  );
}

function composeDefaultCap(compose: string): number {
  return parseCaddySize(
    mustMatch(
      /MAX_REQUEST_BODY_SIZE: \$\{MAX_REQUEST_BODY_SIZE:-([^}]+)\}/.exec(
        compose,
      ),
      "Compose MAX_REQUEST_BODY_SIZE default",
    )[1],
  );
}

function section(compose: string, startMarker: string, endMarker: string) {
  const start = compose.indexOf(startMarker);
  const end = compose.indexOf(endMarker, start);
  if (start < 0 || end < 0 || end <= start) {
    throw new Error(`Missing Compose section ${startMarker}..${endMarker}`);
  }
  return compose.slice(start, end);
}

describe("deployment configuration", () => {
  it("keeps the app loopback-only and does not put either service on host networking", () => {
    const compose = readRepoFile("docker-compose.yml");
    const caddyfile = readRepoFile("docker/caddy/Caddyfile");
    const caddy = section(compose, "  caddy:", "\nvolumes:");

    expect(compose).not.toMatch(/network_mode:\s*host/);
    expect(compose).toContain('"127.0.0.1:${APP_PORT:-3000}:3000"');
    expect(caddy).toContain('"80:80"');
    expect(caddy).toContain('"443:443"');
    expect(caddy).not.toContain("3000:3000");
    expect(caddyfile).toContain("reverse_proxy app:3000");

    // Caddy reaches the app over a dedicated edge network, not db/clamav.
    expect(compose).toMatch(/^networks:\r?\n  edge:\r?$/m);
    const app = section(compose, "  app:", "\n  caddy:");
    expect(app).toContain("- default");
    expect(app).toContain("- edge");
    expect(caddy).toContain("- edge");
    expect(caddy).not.toContain("- default");

    // Exactly one published app mapping, and it must stay on loopback.
    const appPorts = section(app, "    ports:", "    volumes:");
    const mappings = appPorts
      .split(/\r?\n/)
      .filter((line) => /^\s*-\s+/.test(line));
    expect(mappings).toHaveLength(1);
    expect(mappings[0]).toContain("127.0.0.1:");
    expect(appPorts).not.toMatch(/0\.0\.0\.0|"3000:3000"/);
  });

  it("persists documents and staging outside the container", () => {
    const compose = readRepoFile("docker-compose.yml");
    const dockerfile = readRepoFile("Dockerfile");

    expect(compose).toContain(
      "DOCUMENTS_ROOT: ${DOCUMENTS_ROOT:-/app/storage/documents}",
    );
    expect(compose).toContain(
      "STAGING_ROOT: ${STAGING_ROOT:-/app/storage/staging}",
    );
    expect(compose).toContain(
      "${DOCUMENTS_HOST_PATH:-documents_data}:/app/storage/documents",
    );
    expect(compose).toContain(
      "${STAGING_HOST_PATH:-staging_data}:/app/storage/staging",
    );
    for (const volume of [
      "documents_data",
      "staging_data",
      "quarantine_data",
      "caddy_data",
      "caddy_config",
    ]) {
      expect(compose).toMatch(new RegExp(`^  ${volume}:\\r?$`, "m"));
    }

    // A fresh named volume must already be writable and have the health sentinel.
    expect(dockerfile).toContain("mkdir -p /data/documents /data/staging");
    expect(dockerfile).toContain("touch /data/documents/.healthcheck");
    expect(dockerfile).toContain("chown -R node:node /data");
    expect(dockerfile).toMatch(/HOSTNAME=0\.0\.0\.0/);
  });

  it("carries the Server Actions encryption key through build and runtime", () => {
    const compose = readRepoFile("docker-compose.yml");
    const dockerfile = readRepoFile("Dockerfile");
    const envExample = readRepoFile(".env.example");
    const app = section(compose, "  app:", "\n  caddy:");
    const environmentIndex = app.indexOf("    environment:");
    const buildSection = app.slice(0, environmentIndex);
    const runtimeSection = app.slice(environmentIndex);

    expect(buildSection).toContain("args:");
    expect(buildSection).toContain(
      "NEXT_SERVER_ACTIONS_ENCRYPTION_KEY: ${NEXT_SERVER_ACTIONS_ENCRYPTION_KEY:-}",
    );
    expect(runtimeSection).toContain(
      "NEXT_SERVER_ACTIONS_ENCRYPTION_KEY: ${NEXT_SERVER_ACTIONS_ENCRYPTION_KEY:-}",
    );

    const argIndex = dockerfile.indexOf(
      "ARG NEXT_SERVER_ACTIONS_ENCRYPTION_KEY=",
    );
    const buildIndex = dockerfile.indexOf(
      "RUN npm run db:generate && npm run build",
    );
    expect(argIndex).toBeGreaterThan(-1);
    expect(buildIndex).toBeGreaterThan(-1);
    expect(argIndex).toBeLessThan(buildIndex);
    expect(dockerfile).toContain(
      "ENV NEXT_SERVER_ACTIONS_ENCRYPTION_KEY=${NEXT_SERVER_ACTIONS_ENCRYPTION_KEY}",
    );

    // Never ship a real key or a production domain in the example file.
    expect(envExample).toMatch(/^NEXT_SERVER_ACTIONS_ENCRYPTION_KEY=\r?$/m);
    expect(envExample).toMatch(/^APP_DOMAIN=\r?$/m);
    expect(envExample).toMatch(/^CADDYFILE=\.\/docker\/caddy\/Caddyfile\r?$/m);
    expect(readRepoFile(".dockerignore")).toMatch(/^docker\/caddy\/certs\r?$/m);
    expect(readRepoFile(".dockerignore")).toMatch(/^storage\r?$/m);
    expect(readRepoFile(".dockerignore")).toMatch(/^nhit_ssl_files\r?$/m);
    expect(readRepoFile(".gitignore")).toMatch(/^nhit_ssl_files\/\r?$/m);
  });

  it("aligns the Caddy, Next proxy, and Server Action body limits numerically", () => {
    const compose = readRepoFile("docker-compose.yml");
    const envExample = readRepoFile(".env.example");
    const acme = readRepoFile("docker/caddy/Caddyfile");
    const custom = readRepoFile("docker/caddy/Caddyfile.custom-cert");
    const nextProxy = nextConfig.experimental?.proxyClientMaxBodySize;
    const nextActions = nextConfig.experimental?.serverActions?.bodySizeLimit;

    expect(typeof nextProxy).toBe("string");
    expect(typeof nextActions).toBe("string");
    const proxyCap = parseNextSize(nextProxy as string);
    const actionCap = parseNextSize(nextActions as string);
    expect(proxyCap).toBe(26 * 1_024 * 1_024);
    expect(actionCap).toBe(1 * 1_024 * 1_024);
    expect(actionCap).toBeLessThan(proxyCap);

    const envCap = parseCaddySize(
      mustMatch(
        /^MAX_REQUEST_BODY_SIZE=(\S+)\r?$/m.exec(envExample),
        ".env.example MAX_REQUEST_BODY_SIZE",
      )[1],
    );
    expect(envCap).toBe(proxyCap);

    // Next's "mb" is binary; Caddy must use MiB to match it. "26MB" would be
    // 26,000,000 bytes, below the app's 25 MiB total-upload cap.
    expect(caddyDefaultCap(acme)).toBe(proxyCap);
    expect(caddyDefaultCap(custom)).toBe(proxyCap);
    expect(composeDefaultCap(compose)).toBe(proxyCap);
    expect(proxyCap).toBeGreaterThan(MAX_TOTAL_UPLOAD_BYTES + 64 * 1_024);
  });

  it("keeps public ACME and explicit custom-certificate TLS variants distinct", () => {
    const acme = readRepoFile("docker/caddy/Caddyfile");
    const custom = readRepoFile("docker/caddy/Caddyfile.custom-cert");

    expect(acme).toContain("{$APP_DOMAIN}");
    expect(acme).not.toContain("{$APP_DOMAIN:localhost}");
    expect(acme).not.toMatch(/^\s*tls\s+/m);
    expect(acme).not.toContain("auto_https");

    expect(custom).toContain("{$APP_DOMAIN}");
    expect(custom).not.toContain("{$APP_DOMAIN:localhost}");
    expect(custom).toContain("auto_https disable_certs");
    expect(custom).toMatch(
      /^\s*tls\s+\/certs\/fullchain\.pem\s+\/certs\/privkey\.pem\s*$/m,
    );

    // The NHIT bundle comment must document leaf -> intermediate -> cross-root.
    const leaf = custom.indexOf("STAR_nhit_co_in.crt");
    const intermediate = custom.indexOf(
      "SectigoPublicServerAuthenticationCADVR36.crt",
    );
    const crossRoot = custom.indexOf(
      "SectigoPublicServerAuthenticationRootR46_USERTrust.crt",
    );
    expect(leaf).toBeGreaterThan(-1);
    expect(intermediate).toBeGreaterThan(leaf);
    expect(crossRoot).toBeGreaterThan(intermediate);
  });

  it("preserves streaming and forwarded headers in both Caddy variants", () => {
    for (const path of [
      "docker/caddy/Caddyfile",
      "docker/caddy/Caddyfile.custom-cert",
    ]) {
      const caddyfile = readRepoFile(path);

      expect(caddyfile).toContain("reverse_proxy app:3000");
      expect(caddyfile).toContain("flush_interval -1");
      expect(caddyfile).toContain("header_up X-Real-IP {remote_host}");
      expect(caddyfile).toContain("header_up -Accept-Encoding");
      expect(caddyfile).toContain("compression off");
      // Site-level compression would reintroduce buffering.
      expect(caddyfile).not.toMatch(/^\s*encode\s/m);
      // Caddy supplies Host/X-Forwarded-* itself; these would clobber them.
      expect(caddyfile).not.toMatch(/header_up\s+(Host|X-Forwarded-)/);
    }
  });

  it("mounts the Caddyfile and certificate directory read-only with persistent state", () => {
    const compose = readRepoFile("docker-compose.yml");
    const caddy = section(compose, "  caddy:", "\nvolumes:");

    expect(caddy).toContain("caddy:2.10.2-alpine");
    expect(caddy).toContain('profiles: ["tls"]');
    expect(caddy).toContain("APP_DOMAIN: ${APP_DOMAIN:-}");
    expect(caddy).toContain(
      'entrypoint: ["/bin/sh", "/usr/local/bin/caddy-entrypoint"]',
    );
    expect(caddy).toContain(
      "./docker/caddy/entrypoint.sh:/usr/local/bin/caddy-entrypoint:ro",
    );
    expect(caddy).toContain(
      "${CADDYFILE:-./docker/caddy/Caddyfile}:/etc/caddy/Caddyfile:ro",
    );
    expect(caddy).toContain(
      "${CADDY_CERT_DIR:-./docker/caddy/certs}:/certs:ro",
    );
    expect(caddy).toContain("caddy_data:/data");
    expect(caddy).toContain("caddy_config:/config");

    const entrypoint = readRepoFile("docker/caddy/entrypoint.sh");
    expect(
      existsSync(new URL("../docker/caddy/entrypoint.sh", import.meta.url)),
    ).toBe(true);
    expect(entrypoint).toContain(': "${APP_DOMAIN:?');
    expect(entrypoint).toContain(
      "exec caddy run --config /etc/caddy/Caddyfile --adapter caddyfile",
    );
    const setIndex = entrypoint.indexOf("set -eu");
    const guardIndex = entrypoint.indexOf(': "${APP_DOMAIN:?');
    const execIndex = entrypoint.indexOf("exec caddy run");
    expect(setIndex).toBeGreaterThan(-1);
    expect(guardIndex).toBeGreaterThan(setIndex);
    expect(execIndex).toBeGreaterThan(guardIndex);
  });
});
