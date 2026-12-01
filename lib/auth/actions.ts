"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { changePassword, login, logout } from "@/lib/auth";

export type AuthActionState = {
  error?: string;
  /** Set only after a fully validated password change. */
  success?: boolean;
  /** Internal, server-controlled destination for the client to navigate to. */
  destination?: string;
};

/**
 * The action owns this destination. It is never derived from formData, query
 * parameters, or any other user-controlled input, so it cannot be used as an
 * open-redirect vector. The client performs a full-document navigation to it.
 */
const CHANGE_PASSWORD_DESTINATION = "/dashboard";

function getString(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

/**
 * Auth checks read `mustChangePassword` from the database on every request, but
 * a Server Action redirect is a client-side navigation. Without invalidation,
 * the router can reuse a prefetched/streamed tree from before the password
 * change, where `requireUser()` still saw `mustChangePassword = true`, and
 * bounce the user straight back to `/change-password`. (Sign-in does not need
 * this: `login()` sets the session cookie, which already clears the cache.)
 */
function invalidateAuthState() {
  revalidatePath("/", "layout");
}

export async function loginAction(
  _previousState: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const requestHeaders = await headers();
  const result = await login(
    getString(formData, "username"),
    getString(formData, "password"),
    {
      ip: requestHeaders.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
      userAgent: requestHeaders.get("user-agent"),
    },
  );

  if (result.ok) redirect("/dashboard");
  if (result.reason === "locked") {
    return { error: "This account is temporarily locked. Try again later." };
  }
  return { error: "Username or password is incorrect." };
}

export async function logoutAction() {
  await logout();
  redirect("/login");
}

export async function changePasswordAction(
  _previousState: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const currentPassword = getString(formData, "currentPassword");
  const newPassword = getString(formData, "newPassword");
  const confirmPassword = getString(formData, "confirmPassword");

  if (newPassword !== confirmPassword) {
    return { error: "The new passwords do not match." };
  }
  const result = await changePassword(currentPassword, newPassword);
  if (result.ok) {
    // Invalidate cached auth state, then hand the fixed internal destination
    // back to the client. Do NOT call Next's redirect() here: in a Server
    // Action it is a client-side RSC/soft navigation that can reuse the stale
    // route tree and bounce the user back to /change-password.
    invalidateAuthState();
    return { success: true, destination: CHANGE_PASSWORD_DESTINATION };
  }
  if (result.reason === "policy") {
    return { error: "Password must be at least 12 characters." };
  }
  return {
    error: "The current password is incorrect or your session expired.",
  };
}
