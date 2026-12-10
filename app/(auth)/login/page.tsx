import { getEntraConfigStatus } from "@/lib/auth/entra-config";
import { LoginForm } from "./login-form";
import { SsoButton } from "./sso-button";

// Login reads the generic error query parameter and the runtime SSO config.
export const instant = false;

const GENERIC_SSO_ERROR = "Microsoft sign-in could not be completed.";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string | string[] }>;
}) {
  const params = await searchParams;
  const hadSsoError = Boolean(params.error);
  const entraStatus = getEntraConfigStatus();

  return (
    <main className="bg-canvas text-ink flex min-h-screen w-full items-center justify-center px-4 py-10 sm:px-6">
      <div className="border-line bg-surface w-full max-w-sm rounded-xl border p-6 shadow-sm sm:p-8">
        <h1 className="text-ink mb-6 text-center text-2xl font-semibold tracking-tight">
          Sign in
        </h1>

        {hadSsoError ? (
          <p
            className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700"
            role="alert"
          >
            {GENERIC_SSO_ERROR}
          </p>
        ) : null}

        <SsoButton disabled={entraStatus !== "configured"} />

        <div className="my-6 flex items-center gap-3" aria-hidden>
          <span className="bg-line h-px flex-1" />
          <span className="text-muted-ink text-xs"> or </span>
          <span className="bg-line h-px flex-1" />
        </div>

        <LoginForm />
      </div>
    </main>
  );
}
