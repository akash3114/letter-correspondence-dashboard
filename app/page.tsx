import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";

export const instant = false;

export default async function Home() {
  await connection();
  const user = await getCurrentUser();
  redirect(
    user
      ? user.mustChangePassword
        ? "/change-password"
        : "/dashboard"
      : "/login",
  );
}
