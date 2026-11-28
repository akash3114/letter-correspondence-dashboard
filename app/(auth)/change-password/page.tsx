import { connection } from "next/server";
import { requireUser } from "@/lib/auth";
import { ChangePasswordForm } from "./change-password-form";

export const instant = false;

export default async function ChangePasswordPage() {
  await connection();
  const user = await requireUser({ allowPasswordChange: true });

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-6 py-16">
      <div className="mb-8 space-y-3">
        <p className="text-muted-foreground text-sm font-medium tracking-wide">
          Account security
        </p>
        <h1 className="text-3xl font-semibold tracking-tight">
          Change your password
        </h1>
        <p className="text-muted-foreground text-sm leading-6">
          {user.mustChangePassword
            ? "Choose a new password before continuing."
            : "Your new password must be at least 12 characters."}
        </p>
      </div>
      <ChangePasswordForm username={user.username} />
    </main>
  );
}
