"use server";

import { cookies, headers } from "next/headers";
import { getInternalAuth } from "@/lib/auth/better-auth";
import { getEntraConfig } from "@/lib/auth/entra-config";

export type SsoActionState = {
  url?: string;
  error?: string;
};

type CookieOptions = {
  path?: string;
  domain?: string;
  maxAge?: number;
  expires?: Date;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: "lax" | "strict" | "none";
};

const GENERIC_ERROR =
  "Microsoft sign-in could not be started. Contact your administrator.";

/**
 * Better Auth signs cookies by URL-encoding the `<value>.<signature>` pair
 * (`signCookieValue`). Next's `cookies().set()` then URL-encodes the value it
 * receives (`stringifyCookie`). Passing the header value through unchanged
 * therefore encodes it twice, and Better Auth's single decode on the callback
 * no longer reproduces the signed value. Decode exactly once so Next's
 * serializer restores the wire form the browser must send back.
 */
function decodeCookieValue(value: string): string {
  if (!value.includes("%")) return value;
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function parseSetCookie(raw: string): {
  name: string;
  value: string;
  options: CookieOptions;
} | null {
  const [pair, ...attributes] = raw.split(";");
  const separator = pair.indexOf("=");
  if (separator <= 0) return null;
  const name = pair.slice(0, separator).trim();
  const value = decodeCookieValue(pair.slice(separator + 1).trim());
  if (!name) return null;

  const options: CookieOptions = {};
  for (const attribute of attributes) {
    const [rawKey, ...rawValue] = attribute.trim().split("=");
    const key = rawKey.toLowerCase();
    const attributeValue = rawValue.join("=").trim();
    if (key === "path") options.path = attributeValue;
    else if (key === "domain") options.domain = attributeValue;
    else if (key === "max-age") options.maxAge = Number(attributeValue);
    else if (key === "expires") options.expires = new Date(attributeValue);
    else if (key === "httponly") options.httpOnly = true;
    else if (key === "secure") options.secure = true;
    else if (key === "samesite") {
      const sameSite = attributeValue.toLowerCase();
      if (sameSite === "lax" || sameSite === "strict" || sameSite === "none") {
        options.sameSite = sameSite;
      }
    }
  }
  return { name, value, options };
}

async function forwardResponseCookies(response: Response) {
  const setCookies = response.headers.getSetCookie();
  if (setCookies.length === 0) {
    throw new Error(
      "The Microsoft sign-in response did not set a state cookie.",
    );
  }
  const cookieStore = await cookies();
  for (const raw of setCookies) {
    const parsed = parseSetCookie(raw);
    if (!parsed) continue;
    cookieStore.set(parsed.name, parsed.value, parsed.options);
  }
}

/**
 * Starts the Microsoft authorization-code flow through the server-only Better
 * Auth instance. `/api/auth/sign-in/social` stays disabled on the public route.
 * No form value controls either redirect target.
 *
 * The internal response's Set-Cookie header is forwarded explicitly. Relying on
 * the Next cookie plugin alone is not sufficient for a programmatic API call:
 * the state cookie must be written before the browser leaves for Microsoft.
 */
export async function startSsoAction(
  _previousState: SsoActionState,
  _formData: FormData,
): Promise<SsoActionState> {
  void _previousState;
  void _formData;
  try {
    const config = getEntraConfig();
    const callbackURL = new URL("/", config.appOrigin).toString();
    // Better Auth appends the concrete error code. The login page maps any
    // code to one generic message and never echoes it.
    const errorCallbackURL = new URL("/login", config.appOrigin).toString();

    const response = await getInternalAuth().api.signInSocial({
      body: {
        provider: "microsoft",
        callbackURL,
        errorCallbackURL,
        disableRedirect: true,
      },
      headers: await headers(),
      asResponse: true,
    });
    if (!response.ok) return { error: GENERIC_ERROR };

    const data = (await response.json()) as { url?: string };
    const url = data.url;
    if (!url) return { error: GENERIC_ERROR };

    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return { error: GENERIC_ERROR };
    }
    if (
      parsed.origin !== config.authority ||
      parsed.pathname !== `/${config.tenantId}/oauth2/v2.0/authorize`
    ) {
      return { error: GENERIC_ERROR };
    }

    await forwardResponseCookies(response);
    return { url };
  } catch {
    return { error: GENERIC_ERROR };
  }
}
