"use client";

import { useActionState, useEffect } from "react";
import { startSsoAction, type SsoActionState } from "@/lib/auth/sso-actions";

const initialState: SsoActionState = {};

export function SsoButton() {
  const [state, action, pending] = useActionState(startSsoAction, initialState);

  useEffect(() => {
    if (state.url) window.location.assign(state.url);
  }, [state.url]);

  return (
    <form action={action} className="space-y-3">
      <button
        className="bg-primary text-primary-foreground flex w-full items-center justify-center gap-2 rounded-md px-4 py-2.5 text-sm font-semibold disabled:opacity-60"
        disabled={pending}
        type="submit"
      >
        <span aria-hidden className="grid grid-cols-2 gap-0.5">
          <span className="h-2 w-2 bg-[#f25022]" />
          <span className="h-2 w-2 bg-[#7fba00]" />
          <span className="h-2 w-2 bg-[#00a4ef]" />
          <span className="h-2 w-2 bg-[#ffb900]" />
        </span>
        {pending ? "Redirecting to Microsoft…" : "Continue with Microsoft"}
      </button>
      {state.error ? (
        <p aria-live="polite" className="text-destructive text-sm" role="alert">
          {state.error}
        </p>
      ) : null}
    </form>
  );
}
