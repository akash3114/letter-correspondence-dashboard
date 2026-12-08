/*
 * Read-only Microsoft Graph connectivity spike for the development document
 * library. It obtains an app-only token, reads the site, reads the drive and
 * lists one root child. It never writes and never prints IDs, URLs, tokens or
 * secrets: only sanitized HTTP statuses are returned.
 *
 *   npm run graph:spike
 */
import path from "node:path";
import { pathToFileURL } from "node:url";

import {
  GraphConfigError,
  readGraphConfig,
  type GraphConfig,
} from "../lib/documents/graph-config";

const TOKEN_BASE_URL = "https://login.microsoftonline.com";
const GRAPH_BASE_URL = "https://graph.microsoft.com/v1.0";
const GRAPH_SCOPE = "https://graph.microsoft.com/.default";
const REQUEST_TIMEOUT_MS = 15_000;

export type GraphSpikeStep = "token" | "site" | "drive" | "rootChildren";
export type GraphSpikeError = "network" | "invalid-token-response";

export type GraphSpikeResult = {
  authenticated: boolean;
  tokenStatus: number | null;
  siteStatus: number | null;
  driveStatus: number | null;
  rootChildrenStatus: number | null;
  writeTested: false;
  blocked: boolean;
  blockedStatus: number | null;
  ok: boolean;
  failedStep: GraphSpikeStep | null;
  error: GraphSpikeError | null;
};

export type GraphFetch = (url: string, init?: RequestInit) => Promise<Response>;

function emptyResult(): GraphSpikeResult {
  return {
    authenticated: false,
    tokenStatus: null,
    siteStatus: null,
    driveStatus: null,
    rootChildrenStatus: null,
    writeTested: false,
    blocked: false,
    blockedStatus: null,
    ok: false,
    failedStep: null,
    error: null,
  };
}

function fail(
  result: GraphSpikeResult,
  step: GraphSpikeStep,
  status: number | null,
  error: GraphSpikeError | null = null,
) {
  result.failedStep = step;
  result.error = error;
  result.blocked = status === 401 || status === 403;
  result.blockedStatus = result.blocked ? status : null;
  return result;
}

async function request(
  fetchImpl: GraphFetch,
  url: string,
  init?: RequestInit,
): Promise<{ response: Response | null; error: GraphSpikeError | null }> {
  try {
    return {
      response: await fetchImpl(url, {
        ...init,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      }),
      error: null,
    };
  } catch {
    return { response: null, error: "network" };
  }
}

async function readAccessToken(response: Response): Promise<string | null> {
  try {
    const body = (await response.json()) as { access_token?: unknown };
    return typeof body.access_token === "string" && body.access_token.length > 0
      ? body.access_token
      : null;
  } catch {
    return null;
  }
}

export async function runGraphSpike(
  config: GraphConfig,
  fetchImpl: GraphFetch = fetch,
): Promise<GraphSpikeResult> {
  const result = emptyResult();

  const tokenRequest = await request(
    fetchImpl,
    `${TOKEN_BASE_URL}/${encodeURIComponent(config.tenantId)}/oauth2/v2.0/token`,
    {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: config.clientId,
        client_secret: config.clientSecret,
        scope: GRAPH_SCOPE,
      }).toString(),
    },
  );
  result.tokenStatus = tokenRequest.response?.status ?? null;

  if (!tokenRequest.response || !tokenRequest.response.ok) {
    return fail(result, "token", result.tokenStatus, tokenRequest.error);
  }

  const accessToken = await readAccessToken(tokenRequest.response);
  if (!accessToken) {
    result.authenticated = true;
    return fail(result, "token", result.tokenStatus, "invalid-token-response");
  }
  result.authenticated = true;

  const headers = {
    accept: "application/json",
    authorization: `Bearer ${accessToken}`,
  };

  const siteRequest = await request(
    fetchImpl,
    `${GRAPH_BASE_URL}/sites/${encodeURIComponent(config.siteId)}`,
    { method: "GET", headers },
  );
  result.siteStatus = siteRequest.response?.status ?? null;
  if (!siteRequest.response || !siteRequest.response.ok) {
    return fail(result, "site", result.siteStatus, siteRequest.error);
  }

  const driveRequest = await request(
    fetchImpl,
    `${GRAPH_BASE_URL}/drives/${encodeURIComponent(config.driveId)}`,
    { method: "GET", headers },
  );
  result.driveStatus = driveRequest.response?.status ?? null;
  if (!driveRequest.response || !driveRequest.response.ok) {
    return fail(result, "drive", result.driveStatus, driveRequest.error);
  }

  const childrenRequest = await request(
    fetchImpl,
    `${GRAPH_BASE_URL}/drives/${encodeURIComponent(config.driveId)}/root/children?$select=id,name&$top=1`,
    { method: "GET", headers },
  );
  result.rootChildrenStatus = childrenRequest.response?.status ?? null;
  if (!childrenRequest.response || !childrenRequest.response.ok) {
    return fail(
      result,
      "rootChildren",
      result.rootChildrenStatus,
      childrenRequest.error,
    );
  }

  result.ok = true;
  return result;
}

async function main() {
  let config: GraphConfig;
  try {
    config = readGraphConfig();
  } catch (error) {
    if (error instanceof GraphConfigError) {
      console.error(error.message);
      process.exitCode = 1;
      return;
    }
    throw error;
  }

  const result = await runGraphSpike(config);
  console.log(JSON.stringify(result, null, 2));

  if (!result.ok) {
    if (result.blocked) {
      console.error(
        `Graph access blocked (HTTP ${result.blockedStatus ?? "unknown"}). Owner action required; permissions were not broadened.`,
      );
    }
    process.exitCode = 1;
  }
}

const entry = process.argv[1];
if (entry && pathToFileURL(path.resolve(entry)).href === import.meta.url) {
  main().catch(() => {
    console.error("Graph spike failed (sanitized).");
    process.exitCode = 1;
  });
}
