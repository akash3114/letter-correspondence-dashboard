export const GRAPH_CONFIG_ENV_KEYS = {
  tenantId: "GRAPH_TENANT_ID",
  clientId: "GRAPH_CLIENT_ID",
  clientSecret: "GRAPH_CLIENT_SECRET",
  siteId: "GRAPH_SITE_ID",
  driveId: "GRAPH_DRIVE_ID",
} as const;

export type GraphConfig = {
  tenantId: string;
  clientId: string;
  clientSecret: string;
  siteId: string;
  driveId: string;
};

export class GraphConfigError extends Error {
  readonly missing: string[];

  constructor(missing: string[]) {
    super(`Missing Microsoft Graph configuration: ${missing.join(", ")}`);
    this.name = "GraphConfigError";
    this.missing = missing;
  }
}

function readValue(
  env: Record<string, string | undefined>,
  key: string,
  missing: string[],
) {
  const value = env[key];
  if (!value || value.trim() === "") {
    missing.push(key);
    return "";
  }
  return value;
}

/**
 * Reads the Microsoft Graph app-only configuration from environment variables.
 * Errors list missing variable names only; values are never included.
 */
export function readGraphConfig(
  env: Record<string, string | undefined> = process.env,
): GraphConfig {
  const missing: string[] = [];
  const config: GraphConfig = {
    tenantId: readValue(env, GRAPH_CONFIG_ENV_KEYS.tenantId, missing),
    clientId: readValue(env, GRAPH_CONFIG_ENV_KEYS.clientId, missing),
    clientSecret: readValue(env, GRAPH_CONFIG_ENV_KEYS.clientSecret, missing),
    siteId: readValue(env, GRAPH_CONFIG_ENV_KEYS.siteId, missing),
    driveId: readValue(env, GRAPH_CONFIG_ENV_KEYS.driveId, missing),
  };

  if (missing.length > 0) {
    throw new GraphConfigError(missing);
  }

  return config;
}
