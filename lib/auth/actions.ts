"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { changePassword, login, logout } from "@/lib/auth";

export type AuthActionState = { error?: string };

function getString(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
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
  if (result.ok) redirect("/dashboard");
  if (result.reason === "policy") {
    return { error: "Password must be at least 12 characters." };
  }
  return {
    error: "The current password is incorrect or your session expired.",
  };
}
