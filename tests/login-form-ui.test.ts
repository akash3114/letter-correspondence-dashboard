import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const readLoginFile = (name: string) =>
  readFileSync(join(process.cwd(), "app", "(auth)", "login", name), "utf8");

const form = readLoginFile("login-form.tsx");
const page = readLoginFile("page.tsx");
const sso = readLoginFile("sso-button.tsx");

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

  it("renders a labelled email field that keeps the username form contract", () => {
    expect(compact(form)).toMatch(
      /<label[^>]*htmlFor="username"[^>]*> Email <\/label>/,
    );

    const email = startTagWith(form, "input", 'id="username"');
    expect(email).not.toBe("");
    expect(email).toContain('type="email"');
    expect(email).toContain('name="username"');
    expect(email).toContain('autoComplete="username"');
    expect(email).toContain("required");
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

  it("adds a non-submitting password visibility toggle with both names", () => {
    const toggle = buttonBlocks.find((block) =>
      block.includes('aria-controls="password"'),
    );
    expect(toggle).toBeDefined();
    expect(toggle).toContain('type="button"');
    expect(toggle).toContain(
      'aria-label={showPassword ? "Hide password" : "Show password"}',
    );
    expect(toggle).toContain('{showPassword ? "Hide" : "Show"}');
    expect(toggle).not.toContain('type="submit"');
    expect(buttonBlocks).toHaveLength(2);
  });

  it("does not offer a forgot-password path", () => {
    expect(form.toLowerCase()).not.toContain("forgot");
    expect(page.toLowerCase()).not.toContain("forgot");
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

    const microsoftAt = page.indexOf("<SsoButton />");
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
});
