"use client";

import { useEffect, useActionState } from "react";
import { changePasswordAction, type AuthActionState } from "@/lib/auth/actions";

const initialState: AuthActionState = {};

export function ChangePasswordForm({ username }: { username: string }) {
  const [state, action, pending] = useActionState(
    changePasswordAction,
    initialState,
  );

  useEffect(() => {
    if (!state.success || !state.destination) return;
    const destination = state.destination;
    // Defense in depth: the action owns this value, but only ever follow a
    // same-origin URL. Resolving it rejects external, protocol-relative and
    // backslash-normalized destinations (an open-redirect guard).
    let target: URL;
    try {
      target = new URL(destination, window.location.origin);
    } catch {
      return;
    }
    if (target.origin !== window.location.origin) return;
    // Full-document navigation: bypass the RSC/soft-navigation router so the
    // stale route tree (where mustChangePassword was still true) cannot be
    // reused to bounce the user back to /change-password.
    window.location.replace(destination);
  }, [state.success, state.destination]);

  return (
    <form action={action} className="space-y-5">
      {/* Password managers need a username in the form to offer password
          save/update; hidden fields satisfy the browser accessibility hint. */}
      <input
        autoComplete="username"
        name="username"
        type="hidden"
        value={username}
      />
      <div className="space-y-2">
        <label className="text-sm font-medium" htmlFor="currentPassword">
          Current password
        </label>
        <input
          autoComplete="current-password"
          className="bg-background w-full rounded-md border px-3 py-2 text-sm"
          id="currentPassword"
          name="currentPassword"
          required
          type="password"
        />
      </div>
      <div className="space-y-2">
        <label className="text-sm font-medium" htmlFor="newPassword">
          New password
        </label>
        <input
          autoComplete="new-password"
          className="bg-background w-full rounded-md border px-3 py-2 text-sm"
          id="newPassword"
          minLength={12}
          name="newPassword"
          required
          type="password"
        />
      </div>
      <div className="space-y-2">
        <label className="text-sm font-medium" htmlFor="confirmPassword">
          Confirm new password
        </label>
        <input
          autoComplete="new-password"
          className="bg-background w-full rounded-md border px-3 py-2 text-sm"
          id="confirmPassword"
          minLength={12}
          name="confirmPassword"
          required
          type="password"
        />
      </div>
      {state.error ? (
        <p aria-live="polite" className="text-destructive text-sm" role="alert">
          {state.error}
        </p>
      ) : null}
      <button
        className="bg-primary text-primary-foreground w-full rounded-md px-4 py-2 text-sm font-medium disabled:opacity-60"
        disabled={pending}
        type="submit"
      >
        {pending ? "Changing password…" : "Change password"}
      </button>
    </form>
  );
}
