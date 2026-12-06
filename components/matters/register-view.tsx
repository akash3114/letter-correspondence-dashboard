import Link from "next/link";
import { Download, Plus } from "lucide-react";
import { RegisterControls } from "@/components/matters/register-controls";
import { RegisterTable } from "@/components/matters/register-table";
import {
  PageHeader,
  primaryButtonClasses,
  secondaryButtonClasses,
} from "@/components/page-header";
import { requireUser } from "@/lib/auth";
import { exportTruncationWarning } from "@/lib/export/limits";
import {
  getRegisterFilterOptions,
  listRegisterMatters,
  parseRegisterFilters,
  registerExportParams,
  type SearchParams,
} from "@/lib/matters";

/** The single canonical register view, served only at /register. */
export async function RegisterView({
  basePath,
  description,
  searchParams,
}: {
  basePath: string;
  description: string;
  searchParams: Promise<SearchParams>;
}) {
  const query = await searchParams;
  const filters = parseRegisterFilters(query);
  const user = await requireUser();
  const [result, options] = await Promise.all([
    listRegisterMatters(user, filters),
    getRegisterFilterOptions(user, filters.projectIds[0] ?? ""),
  ]);
  const params = registerExportParams(filters).toString();
  const exportHref = params ? `/api/export?${params}` : "/api/export";
  const truncationWarning = exportTruncationWarning(result.total);

  return (
    <div className="mx-auto max-w-[90rem] space-y-6">
      <PageHeader
        actions={
          <>
            <Link className={secondaryButtonClasses} href={exportHref}>
              <Download aria-hidden="true" size={16} />
              Export
            </Link>
            <Link className={primaryButtonClasses} href="/claims/new">
              <Plus aria-hidden="true" size={16} />
              New claim
            </Link>
          </>
        }
        description={description}
        eyebrow="Workspace"
        title="Claims register"
      />
      {truncationWarning ? (
        <p
          className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900"
          role="status"
        >
          {truncationWarning}
        </p>
      ) : null}
      <RegisterControls
        basePath={basePath}
        filters={filters}
        options={options}
      />
      <RegisterTable basePath={basePath} result={result} />
    </div>
  );
}
