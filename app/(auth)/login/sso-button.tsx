"use client";

import { useActionState, useEffect } from "react";
import { startSsoAction, type SsoActionState } from "@/lib/auth/sso-actions";

const initialState: SsoActionState = {};

export function SsoButton({ disabled = false }: { disabled?: boolean }) {
  const [state, action, pending] = useActionState(startSsoAction, initialState);

  useEffect(() => {
    if (state.url) window.location.assign(state.url);
  }, [state.url]);

  return (
    <form action={action} aria-label="Microsoft sign-in">
      <button
        className="focus-visible:outline-brand inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 text-sm font-medium text-slate-700 shadow-sm transition hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
        disabled={disabled || pending}
        type="submit"
      >
        <span aria-hidden className="grid grid-cols-2 gap-0.5">
          <span className="h-2.5 w-2.5 bg-[#f25022]" />
          <span className="h-2.5 w-2.5 bg-[#7fba00]" />
          <span className="h-2.5 w-2.5 bg-[#00a4ef]" />
          <span className="h-2.5 w-2.5 bg-[#ffb900]" />
        </span>
        {pending ? "Redirecting to Microsoft…" : "Continue with Microsoft"}
      </button>
      {state.error ? (
        <p
          className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700"
          role="alert"
        >
          {state.error}
        </p>
      ) : null}
    </form>
  );
}
