import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import {
  adminUsersHref,
  parseAdminTab,
  type AdminSearchParams,
} from "@/lib/admin-access";
import { requireUser } from "@/lib/auth";
import { canManageUsers } from "@/lib/authz";
import { PeopleSection } from "./people-section";
import { RolesSection } from "./roles-section";

export const instant = false;

export default async function UsersPage({
  searchParams,
}: {
  searchParams: Promise<AdminSearchParams>;
}) {
  const actor = await requireUser();
  if (!canManageUsers(actor)) notFound();

  const tab = parseAdminTab((await searchParams).tab);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <PageHeader
        eyebrow="Administration"
        title="Users & access"
        description="Create accounts, assign roles, and configure action permissions and scope grants. Temporary passwords must be changed on first sign-in."
      />

      <nav aria-label="User access views" className="border-b border-slate-200">
        <ul className="flex flex-wrap gap-1">
          <li>
            <Link
              aria-current={tab === "people" ? "page" : undefined}
              className={`inline-flex h-10 items-center border-b-2 px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 ${
                tab === "people"
                  ? "border-teal-700 text-teal-800"
                  : "border-transparent text-slate-600 hover:text-slate-950"
              }`}
              href={adminUsersHref("people")}
            >
              People
            </Link>
          </li>
          <li>
            <Link
              aria-current={tab === "roles" ? "page" : undefined}
              className={`inline-flex h-10 items-center border-b-2 px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 ${
                tab === "roles"
                  ? "border-teal-700 text-teal-800"
                  : "border-transparent text-slate-600 hover:text-slate-950"
              }`}
              href={adminUsersHref("roles")}
            >
              Roles &amp; departments
            </Link>
          </li>
        </ul>
      </nav>

      {tab === "roles" ? <RolesSection /> : <PeopleSection />}
    </div>
  );
}
