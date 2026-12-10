import { getEntraConfigStatus } from "@/lib/auth/entra-config";
import { LoginForm } from "./login-form";
import { SsoButton } from "./sso-button";

// Login reads the generic error query parameter and the runtime SSO config.
export const instant = false;

const GENERIC_SSO_ERROR =
  "Microsoft sign-in could not be completed. Contact your administrator.";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string | string[] }>;
}) {
  const params = await searchParams;
  const hadSsoError = Boolean(params.error);
  const entraStatus = getEntraConfigStatus();

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-6 py-16">
      <div className="mb-8 space-y-3">
        <p className="text-muted-foreground text-sm font-medium tracking-wide">
          Claims dashboard
        </p>
        <h1 className="text-3xl font-semibold tracking-tight">Sign in</h1>
        <p className="text-muted-foreground text-sm leading-6">
          Use your organisation Microsoft account. Local accounts are reserved
          for approved break-glass access.
        </p>
      </div>

      {hadSsoError ? (
        <p
          aria-live="polite"
          className="text-destructive mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm"
          role="alert"
        >
          {GENERIC_SSO_ERROR}
        </p>
      ) : null}

      {entraStatus === "configured" ? (
        <SsoButton />
      ) : (
        <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
          {entraStatus === "invalid"
            ? "Microsoft Entra sign-in is misconfigured. Contact your administrator."
            : "Microsoft Entra sign-in is not configured in this environment. Contact your administrator."}
        </p>
      )}

      <div className="my-6 flex items-center gap-3" aria-hidden>
        <span className="h-px flex-1 bg-slate-200" />
        <span className="text-xs font-medium tracking-wide text-slate-500 uppercase">
          or
        </span>
        <span className="h-px flex-1 bg-slate-200" />
      </div>

      <details className="rounded-lg border border-slate-200 bg-slate-50/60 p-4">
        <summary className="cursor-pointer text-sm font-medium text-slate-800">
          Local / break-glass sign-in
        </summary>
        <div className="mt-4 space-y-3">
          <p className="text-muted-foreground text-sm leading-6">
            Local accounts are approved exceptions only. They are reviewed by an
            administrator and are not the normal sign-in path.
          </p>
          <LoginForm />
        </div>
      </details>
    </main>
  );
}
