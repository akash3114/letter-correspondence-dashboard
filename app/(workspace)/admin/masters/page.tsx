import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Suspense } from "react";
import { PageHeader, PageLoading } from "@/components/page-header";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/authz";
import { masters } from "@/lib/master-data";

export default function MasterDataPage() {
  return (
    <Suspense fallback={<PageLoading />}>
      <MasterData />
    </Suspense>
  );
}

async function MasterData() {
  const user = await requireUser();
  if (user.role.key !== "SUPER_ADMIN" || !can(user, "configure")) {
    throw new Error("You do not have permission to manage master data.");
  }
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader
        title="Master data"
        description="Maintain the reference values used in claims and correspondence."
      />
      <section
        aria-labelledby="reference-data"
        className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"
      >
        <div className="border-b border-slate-200 px-5 py-4">
          <h2
            id="reference-data"
            className="text-base font-semibold text-slate-950"
          >
            Reference data
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Choose a category to view and maintain its values.
          </p>
        </div>
        <ul className="divide-y divide-slate-100">
          {Object.entries(masters).map(([key, item]) => (
            <li key={key}>
              <Link
                href={`/admin/masters/${key}`}
                className="group flex items-center justify-between gap-4 px-5 py-4 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-teal-700"
              >
                <span>
                  <span className="block text-sm font-semibold text-slate-900">
                    {item.title}
                  </span>
                  <span className="mt-1 block text-sm text-slate-600">
                    {item.description}
                  </span>
                </span>
                <ArrowRight
                  aria-hidden="true"
                  size={18}
                  className="shrink-0 text-slate-400 group-hover:text-teal-700"
                />
              </Link>
            </li>
          ))}
        </ul>
      </section>
      <p className="text-sm text-slate-600">
        Statuses, transitions, ageing buckets and approval rules are edited in{" "}
        <Link
          className="font-medium text-teal-800 hover:underline"
          href="/admin/workflow"
        >
          Workflow configuration
        </Link>
        . System settings are under{" "}
        <Link
          className="font-medium text-teal-800 hover:underline"
          href="/admin/settings"
        >
          Settings
        </Link>
        .
      </p>
    </div>
  );
}
