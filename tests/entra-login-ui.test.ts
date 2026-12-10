import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ORIGIN = "http://localhost:3000";
const TENANT = "11111111-1111-4111-8111-111111111111";
const CLIENT_ID = "22222222-2222-4222-8222-222222222222";

const mocks = vi.hoisted(() => ({
  signInSocial: vi.fn(),
  cookieSet: vi.fn(),
}));

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ origin: "http://localhost:3000" }),
  cookies: async () => ({ set: mocks.cookieSet }),
}));
vi.mock("@/lib/auth/better-auth", () => ({
  getInternalAuth: () => ({ api: { signInSocial: mocks.signInSocial } }),
}));

const saved: Record<string, string | undefined> = {};
for (const key of [
  "NODE_ENV",
  "BETTER_AUTH_URL",
  "APP_ORIGIN",
  "ENTRA_TENANT_ID",
  "ENTRA_CLIENT_ID",
  "ENTRA_CLIENT_SECRET",
]) {
  saved[key] = process.env[key];
}
(process.env as Record<string, string | undefined>).NODE_ENV = "test";
process.env.BETTER_AUTH_URL = ORIGIN;
process.env.APP_ORIGIN = ORIGIN;
process.env.ENTRA_TENANT_ID = TENANT;
process.env.ENTRA_CLIENT_ID = CLIENT_ID;
process.env.ENTRA_CLIENT_SECRET = "login-ui-secret";

const { startSsoAction } = await import("@/lib/auth/sso-actions");

function form(values: Record<string, string> = {}) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

describe("Entra login UI source", () => {
  const page = readFileSync(
    join(process.cwd(), "app", "(auth)", "login", "page.tsx"),
    "utf8",
  );
  const button = readFileSync(
    join(process.cwd(), "app", "(auth)", "login", "sso-button.tsx"),
    "utf8",
  );

  it("makes Microsoft the first action above an always-visible local form", () => {
    expect(page).toContain("SsoButton");
    expect(page).toContain("<LoginForm />");
    expect(page).not.toContain("<details");
    expect(page).not.toContain("<summary");
    expect(page.toLowerCase()).not.toContain("break-glass");
    expect(page.toLowerCase()).not.toContain("organisation");
    expect(page.toLowerCase()).not.toContain("local accounts");
    expect(page.indexOf("SsoButton")).toBeLessThan(
      page.indexOf("<LoginForm />"),
    );
    expect(page).toContain("searchParams: Promise");
  });

  it("uses a generic error and never echoes the query value", () => {
    expect(page).toContain("Microsoft sign-in could not be completed");
    expect(page).not.toContain("params.error}");
    expect(page).not.toContain("error_description");
    expect(button).toContain("Continue with Microsoft");
  });
});

describe("startSsoAction", () => {
  beforeEach(() => {
    mocks.signInSocial.mockReset();
    mocks.cookieSet.mockReset();
    mocks.signInSocial.mockResolvedValue(
      new Response(
        JSON.stringify({
          url: `https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/authorize?state=s`,
        }),
        {
          status: 200,
          headers: {
            "content-type": "application/json",
            "set-cookie":
              "letters.state=signed-state; Path=/; HttpOnly; SameSite=Lax",
          },
        },
      ),
    );
  });

  it("uses only server-controlled callback and error URLs", async () => {
    const result = await startSsoAction(
      {},
      form({
        callbackURL: "https://evil.example",
        errorCallbackURL: "https://evil.example",
        redirectTo: "https://evil.example",
      }),
    );

    expect(result).toEqual({
      url: `https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/authorize?state=s`,
    });
    expect(mocks.signInSocial).toHaveBeenCalledWith(
      expect.objectContaining({
        body: {
          provider: "microsoft",
          callbackURL: `${ORIGIN}/`,
          errorCallbackURL: `${ORIGIN}/login`,
          disableRedirect: true,
        },
        asResponse: true,
      }),
    );
    expect(mocks.cookieSet).toHaveBeenCalledWith(
      "letters.state",
      "signed-state",
      expect.objectContaining({ httpOnly: true, sameSite: "lax" }),
    );
  });

  it("refuses an authorization URL outside the configured authority", async () => {
    mocks.signInSocial.mockResolvedValue(
      new Response(
        JSON.stringify({ url: "https://evil.example/authorize?state=s" }),
        {
          status: 200,
          headers: {
            "content-type": "application/json",
            "set-cookie": "letters.state=signed-state; Path=/; HttpOnly",
          },
        },
      ),
    );

    await expect(startSsoAction({}, form())).resolves.toEqual({
      error: "Microsoft sign-in could not be started.",
    });
  });

  it("refuses a same-origin authorization URL for another tenant path", async () => {
    mocks.signInSocial.mockResolvedValue(
      new Response(
        JSON.stringify({
          url: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize?state=s",
        }),
        {
          status: 200,
          headers: {
            "content-type": "application/json",
            "set-cookie": "letters.state=signed-state; Path=/; HttpOnly",
          },
        },
      ),
    );

    await expect(startSsoAction({}, form())).resolves.toEqual({
      error: "Microsoft sign-in could not be started.",
    });
  });

  it("maps a provider failure to a generic error without details", async () => {
    mocks.signInSocial.mockRejectedValue(new Error("secret token detail"));

    const result = await startSsoAction({}, form());
    expect(result.error).toBe("Microsoft sign-in could not be started.");
    expect(JSON.stringify(result)).not.toContain("secret");
  });
});
