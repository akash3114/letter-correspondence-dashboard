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

  const params = await searchParams;
  const tab = parseAdminTab(params.tab);

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-6">
      <PageHeader
        eyebrow="Administration"
        title="Users & access"
        description="Find people, create accounts, and manage roles and project access. Temporary passwords must be changed at first sign-in. Role and department setup lives in the Roles & departments tab."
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

      {tab === "roles" ? (
        <RolesSection />
      ) : (
        <PeopleSection searchParams={params} />
      )}
    </div>
  );
}
