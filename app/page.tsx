import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { landingPathFor } from "@/lib/authz";

export const instant = false;

export default async function Home() {
  await connection();
  const user = await getCurrentUser();
  // The role-specific landing comes from the database session, never from the
  // request, so `/` cannot be used as an open redirect.
  redirect(
    user
      ? user.mustChangePassword
        ? "/change-password"
        : landingPathFor(user)
      : "/login",
  );
}
