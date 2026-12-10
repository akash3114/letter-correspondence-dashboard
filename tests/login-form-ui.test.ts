import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const readLoginFile = (name: string) =>
  readFileSync(join(process.cwd(), "app", "(auth)", "login", name), "utf8");

const form = readLoginFile("login-form.tsx");
const page = readLoginFile("page.tsx");
const sso = readLoginFile("sso-button.tsx");
const ssoAction = readFileSync(
  join(process.cwd(), "lib", "auth", "sso-actions.ts"),
  "utf8",
);

const compact = (source: string) => source.replace(/\s+/g, " ");

const startTagWith = (source: string, tag: string, marker: string) => {
  let from = 0;
  while (true) {
    const start = source.indexOf(`<${tag}`, from);
    if (start < 0) return "";
    let quote: string | null = null;
    let braces = 0;
    let end = start + tag.length + 1;
    for (; end < source.length; end += 1) {
      const character = source[end];
      if (quote) {
        if (character === quote) quote = null;
      } else if (character === '"' || character === "'" || character === "`") {
        quote = character;
      } else if (character === "{") {
        braces += 1;
      } else if (character === "}") {
        braces = Math.max(0, braces - 1);
      } else if (character === ">" && braces === 0) {
        break;
      }
    }
    const candidate = source.slice(start, end + 1);
    if (candidate.includes(marker)) return candidate;
    from = end + 1;
  }
};

const buttonBlocks = form.match(/<button\b[\s\S]*?<\/button>/g) ?? [];

describe("local sign-in form semantics", () => {
  it("uses a real form wired to the existing local login action", () => {
    expect(form).toContain("useActionState(loginAction");
    expect(compact(form)).toContain("<form action={action}");
    expect(form).toContain("loginAction");
    expect(form).toContain("Signing in…");
    expect(form).toContain("state.error");
    expect(form).toContain("disabled={pending}");
  });

  it("renders a labelled username field that keeps the username form contract", () => {
    expect(compact(form)).toMatch(
      /<label[^>]*htmlFor="username"[^>]*> Username <\/label>/,
    );

    const username = startTagWith(form, "input", 'id="username"');
    expect(username).not.toBe("");
    expect(username).toContain('type="text"');
    expect(username).toContain('name="username"');
    expect(username).toContain('autoComplete="username"');
    expect(username).toContain("required");
  });

  it("renders a labelled password field with current-password autocomplete", () => {
    expect(compact(form)).toMatch(
      /<label[^>]*htmlFor="password"[^>]*> Password <\/label>/,
    );

    const password = startTagWith(form, "input", 'id="password"');
    expect(password).not.toBe("");
    expect(password).toContain('name="password"');
    expect(password).toContain('autoComplete="current-password"');
    expect(password).toContain("required");
    expect(password).toContain('type={showPassword ? "text" : "password"}');
  });

  it("offers one explicit submit control labelled Sign in", () => {
    const submit = buttonBlocks.find((block) =>
      block.includes('type="submit"'),
    );
    expect(submit).toBeDefined();
    expect(submit).toContain('{pending ? "Signing in…" : "Sign in"}');
    expect(submit).not.toContain('type="button"');
    expect(form.match(/type="submit"/g) ?? []).toHaveLength(1);
  });

  it("adds a non-submitting password visibility toggle with an eye icon", () => {
    const toggle = buttonBlocks.find((block) =>
      block.includes('aria-controls="password"'),
    );
    expect(toggle).toBeDefined();
    expect(toggle).toContain('type="button"');
    expect(toggle).toContain('aria-controls="password"');
    expect(toggle).toContain("aria-pressed={showPassword}");
    expect(toggle).toContain(
      'aria-label={showPassword ? "Hide password" : "Show password"}',
    );
    expect(toggle).toContain("{showPassword ? <EyeOffIcon /> : <EyeIcon />}");
    expect(form).toContain("<svg");
    expect(form).toContain('aria-hidden="true"');
    expect(toggle).not.toContain('type="submit"');
    expect(buttonBlocks).toHaveLength(2);
  });

  it("makes the local submit action a full-width brand button", () => {
    const submit = buttonBlocks.find((block) =>
      block.includes('type="submit"'),
    );
    expect(submit).toContain("w-full");
    expect(submit).toContain("bg-brand");
    expect(submit).toContain("text-white");
  });

  it("uses the application's shared light form-control styling", () => {
    expect(form).toContain("border-slate-300");
    expect(form).toContain("bg-white");
    expect(form).toContain("text-slate-900");
    expect(form).toContain("focus-visible:border-brand");
    expect(form).toContain("focus-visible:ring-brand/15");
  });

  it("does not offer a forgot-password path", () => {
    expect(form.toLowerCase()).not.toContain("forgot");
    expect(page.toLowerCase()).not.toContain("forgot");
  });
});

describe("simple sign-in page copy", () => {
  const visibleSources = [page, form, sso];

  it("removes the organisation account and break-glass explanation", () => {
    for (const source of visibleSources) {
      const lower = source.toLowerCase();
      expect(lower).not.toContain("break-glass");
      expect(lower).not.toContain("organisation");
      expect(lower).not.toContain("local accounts");
      expect(lower).not.toContain("approved exceptions");
      expect(lower).not.toContain("use your organisation");
    }
  });

  it("removes helper, support, recovery and alternate-account paths", () => {
    const lower = visibleSources.join("\n").toLowerCase();
    expect(lower).not.toContain("forgot password");
    expect(lower).not.toContain("remember me");
    expect(lower).not.toContain("sign up");
    expect(lower).not.toContain("signup");
    expect(lower).not.toContain("contact support");
    expect(lower).not.toContain("google");
    expect(lower).not.toContain("apple");
    expect(page.toLowerCase()).not.toContain("administrator");
    expect(ssoAction.toLowerCase()).not.toContain("administrator");
  });

  it("does not hide the local form behind a disclosure", () => {
    expect(page).not.toContain("<details");
    expect(page).not.toContain("<summary");
    expect(page).toContain("<LoginForm />");
  });

  it("keeps exactly one Microsoft option above the divider", () => {
    expect(page.match(/<SsoButton\b/g) ?? []).toHaveLength(1);
    expect(compact(sso)).toContain("Continue with Microsoft");
    expect(compact(sso)).not.toContain("Google");
    expect(compact(sso)).not.toContain("Apple");
  });

  it("renders the or divider in lowercase without an uppercase transform", () => {
    const compactPage = compact(page);
    const divider = compactPage.match(
      /<span[^>]*h-px[^>]*\/> <span([^>]*)> or <\/span> <span[^>]*h-px[^>]*\/>/,
    );
    expect(divider).not.toBeNull();
    expect(divider?.[1]).not.toContain("uppercase");
  });

  it("renders the application's light canvas and surface card", () => {
    expect(page).toContain("bg-canvas");
    expect(page).toContain("bg-surface");
    expect(page).toContain("border-line");
    expect(page).toContain("rounded-xl");
    expect(page).toContain("shadow-sm");
    expect(page).not.toContain("bg-slate-950");
    expect(page).not.toContain("[color-scheme:dark]");
  });
});

describe("federated sign-in placement", () => {
  it("keeps Microsoft above an explicit or divider and the local form below", () => {
    const compactPage = compact(page);
    expect(page).toContain("SsoButton");
    expect(sso).toContain("Continue with Microsoft");
    expect(compactPage).toMatch(
      /<span[^>]*h-px[^>]*\/> <span[^>]*> or <\/span> <span[^>]*h-px[^>]*\/>/,
    );

    const microsoftAt = page.indexOf("<SsoButton");
    const dividerAt = page.search(/\bh-px\b/);
    const localAt = page.indexOf("<LoginForm />");
    expect(microsoftAt).toBeGreaterThanOrEqual(0);
    expect(dividerAt).toBeGreaterThan(microsoftAt);
    expect(localAt).toBeGreaterThan(dividerAt);
  });

  it("keeps the SSO action in its own form rather than inside the local form", () => {
    expect(compact(sso)).toContain("<form action={action}");
    expect(sso).toContain("startSsoAction");
    expect(form).not.toContain("startSsoAction");
    expect(page).not.toMatch(/<form\b/);
    expect(form.match(/<form\b/g) ?? []).toHaveLength(1);
    expect(sso.match(/<form\b/g) ?? []).toHaveLength(1);
  });

  it("gives both sign-in forms distinct accessible names", () => {
    expect(compact(form)).toContain(
      '<form action={action} aria-label="Username and password sign-in"',
    );
    expect(compact(sso)).toContain(
      '<form action={action} aria-label="Microsoft sign-in"',
    );
  });

  it("keeps page-level SSO errors concise and free of admin copy", () => {
    expect(page).toContain("Microsoft sign-in could not be completed");
    expect(page.toLowerCase()).not.toContain("administrator");
  });
});
