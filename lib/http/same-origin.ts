import "server-only";

type OriginRequest = Pick<Request, "url" | "headers">;

function firstHeaderValue(value: string | null): string | undefined {
  return value?.split(",")[0]?.trim() || undefined;
}

function addOrigin(origins: Set<string>, value: string): void {
  try {
    const origin = new URL(value).origin;
    if (origin !== "null") origins.add(origin);
  } catch {
    // Ignore malformed forwarding headers rather than widening the allowlist.
  }
}

/**
 * The origins this request may legitimately have come from. The request URL is
 * the primary answer; trusted forwarding headers cover a reverse proxy that
 * terminates TLS or rewrites the internal host.
 */
function allowedOrigins(request: OriginRequest): Set<string> {
  const origins = new Set<string>();

  // A deployment may pin its public origin explicitly. When set, it is the
  // only accepted origin, so forwarding headers cannot widen the allowlist.
  const configuredOrigin = process.env.APP_ORIGIN?.trim();
  if (configuredOrigin) {
    addOrigin(origins, configuredOrigin);
    return origins;
  }

  let requestUrl: URL | undefined;
  try {
    requestUrl = new URL(request.url);
    if (requestUrl.origin !== "null") origins.add(requestUrl.origin);
  } catch {
    return origins;
  }

  const forwardedProto = firstHeaderValue(
    request.headers.get("x-forwarded-proto"),
  );
  const forwardedHost = firstHeaderValue(
    request.headers.get("x-forwarded-host"),
  );
  const host = firstHeaderValue(request.headers.get("host"));
  const protocol = forwardedProto || requestUrl.protocol.replace(/:$/, "");

  if (forwardedHost) addOrigin(origins, `${protocol}://${forwardedHost}`);
  if (host) addOrigin(origins, `${protocol}://${host}`);

  return origins;
}

/**
 * CSRF guard for the streaming upload routes.
 *
 * A browser sends `Origin` on cross-origin POSTs. When it is present it must
 * match this application's origin exactly. A missing `Origin` is accepted only
 * for browser requests that explicitly report `same-origin` or `none` in
 * `Sec-Fetch-Site`; server-to-server callers without either header are
 * rejected instead of being silently trusted.
 */
export function isSameOrigin(request: OriginRequest): boolean {
  const originHeader = request.headers.get("origin");

  if (originHeader !== null) {
    let origin: string;
    try {
      origin = new URL(originHeader).origin;
    } catch {
      return false;
    }
    if (origin === "null") return false;
    return allowedOrigins(request).has(origin);
  }

  const fetchSite = request.headers.get("sec-fetch-site")?.trim().toLowerCase();
  return fetchSite === "same-origin" || fetchSite === "none";
}
