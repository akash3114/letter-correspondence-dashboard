import { permanentRedirect } from "next/navigation";
import {
  legacyRolesRedirectHref,
  type AdminSearchParams,
} from "@/lib/admin-access";

export const instant = false;

export default async function RolesPage({
  searchParams,
}: {
  searchParams: Promise<AdminSearchParams>;
}) {
  return permanentRedirect(legacyRolesRedirectHref(await searchParams));
}
