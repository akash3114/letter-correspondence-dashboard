import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, test } from "vitest";

import {
  GraphConfigError,
  readGraphConfig,
  type GraphConfig,
} from "@/lib/documents/graph-config";
import {
  loadDevelopmentGraphEnvironment,
  parseDevelopmentGraphCredentialFile,
} from "@/scripts/graph-smoke";
import { runGraphSpike } from "@/scripts/graph-spike";

const FAKE_CONFIG: GraphConfig = {
  tenantId: "fake-tenant-id",
  clientId: "fake-client-id",
  clientSecret: "fake-client-secret",
  siteId: "fake-site-id",
  driveId: "fake-dev-drive-id",
};

const FAKE_ACCESS_TOKEN = "fake-access-token";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("readGraphConfig", () => {
  test("reports every missing key name for an empty environment", () => {
    expect(() => readGraphConfig({})).toThrow(GraphConfigError);

    try {
      readGraphConfig({});
    } catch (error) {
      expect(error).toBeInstanceOf(GraphConfigError);
      expect((error as GraphConfigError).missing).toEqual([
        "GRAPH_TENANT_ID",
        "GRAPH_CLIENT_ID",
        "GRAPH_CLIENT_SECRET",
        "GRAPH_SITE_ID",
        "GRAPH_DRIVE_ID",
      ]);
      expect((error as Error).message).toBe(
        "Missing Microsoft Graph configuration: GRAPH_TENANT_ID, GRAPH_CLIENT_ID, GRAPH_CLIENT_SECRET, GRAPH_SITE_ID, GRAPH_DRIVE_ID",
      );
    }
  });

  test("reports only missing key names, never supplied values", () => {
    const suppliedSecret = "unit-test-secret-value";
    const env = {
      GRAPH_TENANT_ID: "unit-test-tenant",
      GRAPH_CLIENT_SECRET: suppliedSecret,
      GRAPH_DRIVE_ID: "   ",
    };

    try {
      readGraphConfig(env);
      throw new Error("Expected readGraphConfig to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(GraphConfigError);
      const configError = error as GraphConfigError;
      expect(configError.missing).toEqual([
        "GRAPH_CLIENT_ID",
        "GRAPH_SITE_ID",
        "GRAPH_DRIVE_ID",
      ]);
      expect(configError.message).not.toContain(suppliedSecret);
      expect(configError.message).not.toContain(env.GRAPH_TENANT_ID);
    }
  });

  test("returns all five values for a complete environment", () => {
    expect(
      readGraphConfig({
        GRAPH_TENANT_ID: FAKE_CONFIG.tenantId,
        GRAPH_CLIENT_ID: FAKE_CONFIG.clientId,
        GRAPH_CLIENT_SECRET: FAKE_CONFIG.clientSecret,
        GRAPH_SITE_ID: FAKE_CONFIG.siteId,
        GRAPH_DRIVE_ID: FAKE_CONFIG.driveId,
      }),
    ).toEqual(FAKE_CONFIG);
  });
});

describe("runGraphSpike", () => {
  test("performs only read requests and returns sanitized statuses", async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const fetchImpl = async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (url.includes("/oauth2/v2.0/token")) {
        return jsonResponse({ access_token: FAKE_ACCESS_TOKEN });
      }
      if (url.includes("/sites/")) {
        return jsonResponse({ id: FAKE_CONFIG.siteId });
      }
      if (url.endsWith("/root/children?$select=id,name&$top=1")) {
        return jsonResponse({ value: [] });
      }
      return jsonResponse({ id: FAKE_CONFIG.driveId });
    };

    const result = await runGraphSpike(FAKE_CONFIG, fetchImpl);

    expect(result).toMatchObject({
      authenticated: true,
      tokenStatus: 200,
      siteStatus: 200,
      driveStatus: 200,
      rootChildrenStatus: 200,
      writeTested: false,
      blocked: false,
      blockedStatus: null,
      ok: true,
      failedStep: null,
      error: null,
    });
    expect(result).not.toHaveProperty("accessToken");

    expect(calls).toHaveLength(4);
    expect(calls[0].url).toBe(
      `https://login.microsoftonline.com/${FAKE_CONFIG.tenantId}/oauth2/v2.0/token`,
    );
    expect(calls[0].init?.method).toBe("POST");
    expect(String(calls[0].init?.body)).toContain(
      "grant_type=client_credentials",
    );
    expect(calls[1].url).toBe(
      `https://graph.microsoft.com/v1.0/sites/${FAKE_CONFIG.siteId}`,
    );
    expect(calls[2].url).toBe(
      `https://graph.microsoft.com/v1.0/drives/${FAKE_CONFIG.driveId}`,
    );
    expect(calls[3].url).toBe(
      `https://graph.microsoft.com/v1.0/drives/${FAKE_CONFIG.driveId}/root/children?$select=id,name&$top=1`,
    );
    expect(calls.slice(1).every((call) => call.init?.method === "GET")).toBe(
      true,
    );

    const serialized = JSON.stringify(result);
    for (const value of Object.values(FAKE_CONFIG)) {
      expect(serialized).not.toContain(value);
    }
    expect(serialized).not.toContain(FAKE_ACCESS_TOKEN);
    expect(serialized).not.toContain("graph.microsoft.com");
  });

  test("stops on a token authorization failure and reports the sanitized status", async () => {
    let requests = 0;
    const result = await runGraphSpike(FAKE_CONFIG, async () => {
      requests += 1;
      return new Response(null, { status: 403 });
    });

    expect(requests).toBe(1);
    expect(result).toMatchObject({
      authenticated: false,
      tokenStatus: 403,
      siteStatus: null,
      driveStatus: null,
      rootChildrenStatus: null,
      writeTested: false,
      blocked: true,
      blockedStatus: 403,
      ok: false,
      failedStep: "token",
    });
  });

  test("stops when site access is unauthorized", async () => {
    let requests = 0;
    const result = await runGraphSpike(FAKE_CONFIG, async (url) => {
      requests += 1;
      if (url.includes("/oauth2/v2.0/token")) {
        return jsonResponse({ access_token: FAKE_ACCESS_TOKEN });
      }
      return new Response(null, { status: 401 });
    });

    expect(requests).toBe(2);
    expect(result).toMatchObject({
      authenticated: true,
      tokenStatus: 200,
      siteStatus: 401,
      driveStatus: null,
      rootChildrenStatus: null,
      blocked: true,
      blockedStatus: 401,
      ok: false,
      failedStep: "site",
    });
  });
});

describe("development credential mapping", () => {
  let directory: string | undefined;

  afterEach(async () => {
    if (directory) await rm(directory, { recursive: true, force: true });
    directory = undefined;
  });

  test("maps only the approved development keys and ignores production", async () => {
    const contents = [
      "| MICROSOFT_TENANT_ID | fake-tenant |",
      "GRAPH_APPLICATION_CLIENT_ID: fake-client",
      "- **GRAPH_CLIENT_SECRET_VALUE** = fake-secret",
      "SHAREPOINT_SITE_ID = fake-site",
      "DEV_SHAREPOINT_DRIVE_ID = fake-dev-drive",
      "PRODUCTION_SHAREPOINT_DRIVE_ID = fake-production-drive",
    ].join("\n");

    expect(parseDevelopmentGraphCredentialFile(contents)).toEqual({
      MICROSOFT_TENANT_ID: "fake-tenant",
      GRAPH_APPLICATION_CLIENT_ID: "fake-client",
      GRAPH_CLIENT_SECRET_VALUE: "fake-secret",
      SHAREPOINT_SITE_ID: "fake-site",
      DEV_SHAREPOINT_DRIVE_ID: "fake-dev-drive",
    });

    directory = await mkdtemp(path.join(tmpdir(), "letters-graph-creds-"));
    const file = path.join(directory, "creds.md");
    await writeFile(file, contents);
    const env = loadDevelopmentGraphEnvironment(file);

    expect(env).toEqual({
      GRAPH_TENANT_ID: "fake-tenant",
      GRAPH_CLIENT_ID: "fake-client",
      GRAPH_CLIENT_SECRET: "fake-secret",
      GRAPH_SITE_ID: "fake-site",
      GRAPH_DRIVE_ID: "fake-dev-drive",
    });
    expect(JSON.stringify(env)).not.toContain("fake-production-drive");
  });

  test("reports missing key names without echoing values", async () => {
    directory = await mkdtemp(path.join(tmpdir(), "letters-graph-creds-"));
    const file = path.join(directory, "creds.md");
    await writeFile(file, "MICROSOFT_TENANT_ID = fake-tenant");

    expect(() => loadDevelopmentGraphEnvironment(file)).toThrow(
      /GRAPH_CLIENT_ID, GRAPH_CLIENT_SECRET, GRAPH_SITE_ID, GRAPH_DRIVE_ID/,
    );
    try {
      loadDevelopmentGraphEnvironment(file);
    } catch (error) {
      expect((error as Error).message).not.toContain("fake-tenant");
    }
  });
});

describe("credential file hygiene", () => {
  test(".gitignore ignores the local SharePoint credentials file", async () => {
    const ignore = await readFile(
      new URL("../.gitignore", import.meta.url),
      "utf8",
    );

    expect(ignore.split(/\r?\n/).map((line) => line.trim())).toContain(
      "sharepoint_creds.md",
    );
  });
});
