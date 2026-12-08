import type { GraphConfig } from "./graph-config";

export const GRAPH_SCOPE = "https://graph.microsoft.com/.default";
export const GRAPH_BASE_URL = "https://graph.microsoft.com/v1.0";
export const TOKEN_ENDPOINT_BASE = "https://login.microsoftonline.com";

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_RETRY_BASE_DELAY_MS = 500;
const MAX_RETRY_DELAY_MS = 60_000;
const TOKEN_EXPIRY_SKEW_MS = 60_000;

export type GraphFetch = (url: string, init?: RequestInit) => Promise<Response>;

export type GraphClientOptions = {
  config: GraphConfig;
  fetchImpl?: GraphFetch;
  tokenEndpointBase?: string;
  graphBaseUrl?: string;
  timeoutMs?: number;
  maxRetries?: number;
  retryBaseDelayMs?: number;
  maxRetryDelayMs?: number;
  tokenExpirySkewMs?: number;
  now?: () => number;
  sleep?: (milliseconds: number) => Promise<void>;
};

export type GraphClient = {
  /** Fetches a Graph-relative path. The bearer token never leaves this client. */
  graphFetch(path: string, init?: RequestInit): Promise<Response>;
  /** PUTs a pre-authenticated upload-session URL; no bearer token is sent. */
  uploadSessionFetch(uploadUrl: string, init?: RequestInit): Promise<Response>;
  getToken(): Promise<string>;
};

export type GraphErrorKind = "request" | "token";

/**
 * Sanitized Graph failure. It deliberately carries only status, Graph error
 * code and request id: never a URL, bearer token, client secret or Graph
 * response message (which can echo request data).
 */
export class GraphError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly requestId?: string;

  constructor(
    status: number,
    code?: string,
    requestId?: string,
    kind: GraphErrorKind = "request",
  ) {
    const label = kind === "token" ? "token request" : "request";
    const details = [
      code ? `code ${code}` : null,
      requestId ? `request ${requestId}` : null,
    ].filter(Boolean);
    super(
      `Microsoft Graph ${label} failed (HTTP ${status}${details.length > 0 ? `, ${details.join(", ")}` : ""}).`,
    );
    this.name = "GraphError";
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

function sanitizedCode(value: unknown): string | undefined {
  return typeof value === "string" && /^[A-Za-z0-9_.-]{1,64}$/.test(value)
    ? value
    : undefined;
}

function sanitizedRequestId(value: string | null): string | undefined {
  return value && /^[A-Za-z0-9-]{1,128}$/.test(value) ? value : undefined;
}

/** Parses only the safe parts of a Graph error response. */
export async function graphErrorFromResponse(
  response: Response,
  kind: GraphErrorKind = "request",
): Promise<GraphError> {
  const requestId = sanitizedRequestId(
    response.headers.get("request-id") ??
      response.headers.get("client-request-id"),
  );
  let code: string | undefined;
  try {
    const body = (await response.clone().json()) as {
      error?: { code?: unknown };
    };
    code = sanitizedCode(body?.error?.code);
  } catch {
    code = undefined;
  } finally {
    await response.body?.cancel().catch(() => undefined);
  }
  return new GraphError(response.status, code, requestId, kind);
}

function networkError(): GraphError {
  return new GraphError(0, "network");
}

function timeoutError(): GraphError {
  return new GraphError(0, "timeout");
}

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === "AbortError") ||
    (error instanceof Error && error.name === "AbortError")
  );
}

function parseRetryAfter(value: string | null, now: number): number | null {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.ceil(seconds * 1000);
  }
  const date = Date.parse(value);
  if (Number.isNaN(date)) return null;
  return Math.max(0, date - now);
}

async function discardResponseBody(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => undefined);
}

function assertRelativeGraphPath(path: string): void {
  // Reject absolute URLs and protocol-relative paths so a caller cannot direct
  // the bearer token at another host.
  if (!path.startsWith("/") || path.startsWith("//")) {
    throw new GraphError(0, "invalidPath");
  }
}

const ALLOWED_REDIRECT_SUFFIXES = [
  ".microsoft.com",
  ".sharepoint.com",
  ".office.com",
  ".microsoft.us",
  ".sharepoint.us",
  ".office365.us",
  ".office.net",
] as const;

function isAllowedGraphHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return ALLOWED_REDIRECT_SUFFIXES.some(
    (suffix) => host === suffix.slice(1) || host.endsWith(suffix),
  );
}

async function assertAllowedFinalHost(response: Response): Promise<void> {
  if (!response.redirected) return;
  let finalUrl: URL;
  try {
    finalUrl = new URL(response.url);
  } catch {
    await discardResponseBody(response);
    throw new GraphError(0, "unexpectedRedirect");
  }
  if (
    finalUrl.protocol !== "https:" ||
    !isAllowedGraphHost(finalUrl.hostname)
  ) {
    await discardResponseBody(response);
    throw new GraphError(0, "unexpectedRedirect");
  }
}

export function createGraphClient(options: GraphClientOptions): GraphClient {
  const config = options.config;
  const fetchImpl = options.fetchImpl ?? fetch;
  const tokenEndpointBase = options.tokenEndpointBase ?? TOKEN_ENDPOINT_BASE;
  const graphBaseUrl = options.graphBaseUrl ?? GRAPH_BASE_URL;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
  const retryBaseDelayMs =
    options.retryBaseDelayMs ?? DEFAULT_RETRY_BASE_DELAY_MS;
  const maxRetryDelayMs = options.maxRetryDelayMs ?? MAX_RETRY_DELAY_MS;
  const tokenExpirySkewMs = options.tokenExpirySkewMs ?? TOKEN_EXPIRY_SKEW_MS;
  const now = options.now ?? Date.now;
  const sleep =
    options.sleep ??
    ((milliseconds: number) =>
      new Promise<void>((resolve) => setTimeout(resolve, milliseconds)));

  let cachedToken: { value: string; expiresAt: number } | null = null;
  let tokenPromise: Promise<{ value: string; expiresAt: number }> | null = null;

  async function requestToken(): Promise<{ value: string; expiresAt: number }> {
    const url = `${tokenEndpointBase}/${encodeURIComponent(config.tenantId)}/oauth2/v2.0/token`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response: Response;
    try {
      response = await fetchImpl(url, {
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
        redirect: "error",
        signal: controller.signal,
      });
    } catch (error) {
      if (isAbortError(error) || controller.signal.aborted)
        throw timeoutError();
      throw networkError();
    } finally {
      clearTimeout(timer);
    }

    if (!response.ok) {
      throw await graphErrorFromResponse(response, "token");
    }

    let body: { access_token?: unknown; expires_in?: unknown };
    try {
      body = (await response.json()) as typeof body;
    } catch {
      throw new GraphError(200, "invalidTokenResponse", undefined, "token");
    }

    if (typeof body.access_token !== "string" || body.access_token === "") {
      throw new GraphError(200, "invalidTokenResponse", undefined, "token");
    }

    const expiresInSeconds = Number(body.expires_in);
    if (!Number.isFinite(expiresInSeconds) || expiresInSeconds <= 0) {
      throw new GraphError(200, "invalidTokenResponse", undefined, "token");
    }

    return {
      value: body.access_token,
      expiresAt:
        now() + Math.max(0, expiresInSeconds * 1000 - tokenExpirySkewMs),
    };
  }

  async function getToken(force = false): Promise<string> {
    if (!force && cachedToken && cachedToken.expiresAt > now()) {
      return cachedToken.value;
    }

    if (tokenPromise) {
      const pending = await tokenPromise;
      if (!force) {
        cachedToken = pending;
        return pending.value;
      }
    }

    tokenPromise = requestToken();
    try {
      cachedToken = await tokenPromise;
      return cachedToken.value;
    } finally {
      tokenPromise = null;
    }
  }

  async function send(
    url: string,
    init: RequestInit | undefined,
    token?: string,
  ): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const signal = init?.signal
      ? AbortSignal.any([init.signal, controller.signal])
      : controller.signal;
    const headers = new Headers(init?.headers);
    if (token) headers.set("authorization", `Bearer ${token}`);

    try {
      return await fetchImpl(url, {
        ...init,
        headers,
        signal,
      });
    } catch (error) {
      if (isAbortError(error) || controller.signal.aborted)
        throw timeoutError();
      throw networkError();
    } finally {
      clearTimeout(timer);
    }
  }

  async function graphFetch(
    path: string,
    init?: RequestInit,
  ): Promise<Response> {
    assertRelativeGraphPath(path);

    let token = await getToken();
    let retries = 0;
    let backoffCount = 0;
    let refreshed = false;

    while (true) {
      const response = await send(`${graphBaseUrl}${path}`, init, token);
      await assertAllowedFinalHost(response);
      const status = response.status;

      if (status === 401 && !refreshed) {
        refreshed = true;
        await discardResponseBody(response);
        token = await getToken(true);
        continue;
      }

      if ((status === 429 || status >= 500) && retries < maxRetries) {
        const retryAfter = parseRetryAfter(
          response.headers.get("retry-after"),
          now(),
        );
        const delay =
          retryAfter ??
          Math.min(maxRetryDelayMs, retryBaseDelayMs * 2 ** backoffCount);
        if (retryAfter === null) backoffCount += 1;
        retries += 1;
        await discardResponseBody(response);
        // Cap server-requested delays so a broken Retry-After cannot park a
        // request indefinitely; retry count remains bounded.
        await sleep(Math.min(delay, maxRetryDelayMs));
        continue;
      }

      if (!response.ok) {
        throw await graphErrorFromResponse(response);
      }

      return response;
    }
  }

  async function uploadSessionFetch(
    uploadUrl: string,
    init?: RequestInit,
  ): Promise<Response> {
    // Upload URLs are pre-authenticated by Graph. Never attach the bearer token
    // to a URL supplied by a response body, and validate the host before sending
    // the first chunk so file bytes cannot be redirected off-tenant.
    let parsedUploadUrl: URL;
    try {
      parsedUploadUrl = new URL(uploadUrl);
    } catch {
      throw new GraphError(0, "invalidUploadUrl");
    }
    if (
      parsedUploadUrl.protocol !== "https:" ||
      !isAllowedGraphHost(parsedUploadUrl.hostname)
    ) {
      throw new GraphError(0, "invalidUploadUrl");
    }
    let retries = 0;
    let backoffCount = 0;

    while (true) {
      const response = await send(uploadUrl, init);
      await assertAllowedFinalHost(response);
      if (
        (response.status === 429 || response.status >= 500) &&
        retries < maxRetries
      ) {
        const retryAfter = parseRetryAfter(
          response.headers.get("retry-after"),
          now(),
        );
        const delay =
          retryAfter ??
          Math.min(maxRetryDelayMs, retryBaseDelayMs * 2 ** backoffCount);
        if (retryAfter === null) backoffCount += 1;
        retries += 1;
        await discardResponseBody(response);
        // Cap server-requested delays so a broken Retry-After cannot park a
        // request indefinitely; retry count remains bounded.
        await sleep(Math.min(delay, maxRetryDelayMs));
        continue;
      }

      if (!response.ok) {
        throw await graphErrorFromResponse(response);
      }
      return response;
    }
  }

  return {
    graphFetch,
    uploadSessionFetch,
    getToken: () => getToken(),
  };
}
