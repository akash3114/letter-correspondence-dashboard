import Link from "next/link";
import { Suspense } from "react";
import { ArrowLeft, Plus } from "lucide-react";
import { notFound } from "next/navigation";
import { MasterForm } from "@/components/masters/master-form";
import {
  PageHeader,
  PageLoading,
  primaryButtonClasses,
} from "@/components/page-header";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/authz";
import { db } from "@/lib/db";
import {
  isMasterKind,
  masters,
  type MasterKind,
  type MasterRow,
} from "@/lib/master-data";

type Props = {
  params: Promise<{ kind: string }>;
  searchParams: Promise<{ edit?: string; new?: string; saved?: string }>;
};

export default function MasterCategoryPage(props: Props) {
  return (
    <Suspense fallback={<PageLoading />}>
      <MasterCategory {...props} />
    </Suspense>
  );
}

async function loadRows(kind: MasterKind): Promise<MasterRow[]> {
  switch (kind) {
    case "entities":
      return db.entity.findMany({ orderBy: { name: "asc" } });
    case "projects":
      return (
        await db.project.findMany({
          orderBy: { name: "asc" },
          include: { entity: true },
        })
      ).map((row) => ({
        id: row.id,
        name: row.name,
        code: row.code,
        isActive: row.isActive,
        entityId: row.entityId,
        entityName: row.entity.name,
        section: row.section ?? "",
        state: row.state ?? "",
        chainage: row.chainage ?? "",
        nhNumber: row.nhNumber ?? "",
        tollPlaza: row.tollPlaza ?? "",
        lengthKm: row.lengthKm?.toString() ?? "",
      }));
    case "parties":
      return (await db.party.findMany({ orderBy: { name: "asc" } })).map(
        ({ kind: partyKind, ...row }) => ({ ...row, partyKind }),
      );
    case "claim-types":
      return db.claimType.findMany({ orderBy: { name: "asc" } });
    case "document-types":
      return db.documentType.findMany({ orderBy: { name: "asc" } });
  }
}

async function MasterCategory({ params, searchParams }: Props) {
  const [{ kind }, query] = await Promise.all([params, searchParams]);
  if (!isMasterKind(kind)) notFound();
  const user = await requireUser();
  if (user.roleKey !== "SUPER_ADMIN" || !(await can(user, "configure"))) {
    throw new Error("You do not have permission to manage master data.");
  }
  const [rows, entityRows] = await Promise.all([
    loadRows(kind),
    kind === "projects"
      ? db.entity.findMany({
          where: { isActive: true },
          orderBy: { name: "asc" },
        })
      : Promise.resolve([]),
  ]);
  const record = query.edit
    ? rows.find((row) => row.id === query.edit)
    : undefined;
  if (query.edit && !record) notFound();
  const showForm = query.new === "1" || !!record;
  const config = masters[kind];
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <Link
        href="/admin/masters"
        className="inline-flex items-center gap-2 text-sm font-medium text-teal-800 hover:underline"
      >
        <ArrowLeft aria-hidden="true" size={16} /> Master data
      </Link>
      <PageHeader
        title={config.title}
        description={config.description}
        actions={
          !showForm && (
            <Link
              className={primaryButtonClasses}
              href={`/admin/masters/${kind}?new=1`}
            >
              <Plus aria-hidden="true" size={16} /> Add {config.singular}
            </Link>
          )
        }
      />
      <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
        Development preview: sign-in, permissions and audit logging are not yet
        connected.
      </div>
      {query.saved === "1" && (
        <p
          role="status"
          className="rounded-lg border border-teal-200 bg-teal-50 p-3 text-sm text-teal-900"
        >
          Changes saved.
        </p>
      )}
      {showForm && (
        <MasterForm
          key={`${kind}-${record?.id ?? "new"}`}
          kind={kind}
          record={record}
          entities={entityRows.map((entity) => ({
            value: entity.id,
            label: `${entity.code} — ${entity.name}`,
          }))}
        />
      )}
      <section
        aria-labelledby="records-heading"
        className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"
      >
        <div className="flex items-center justify-between gap-4 border-b border-slate-200 px-5 py-4">
          <h2 id="records-heading" className="font-semibold text-slate-950">
            All {config.title.toLowerCase()}
          </h2>
          <span className="text-sm text-slate-600">
            {rows.length} {rows.length === 1 ? "record" : "records"}
          </span>
        </div>
        {rows.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-slate-600">
            No {config.title.toLowerCase()} yet. Add one to get started.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[32rem] text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <tr>
                  <th scope="col" className="px-5 py-3">
                    Name
                  </th>
                  {config.code && (
                    <th scope="col" className="px-5 py-3">
                      Code
                    </th>
                  )}
                  {(kind === "projects" ||
                    kind === "parties" ||
                    kind === "document-types") && (
                    <th scope="col" className="px-5 py-3">
                      {kind === "projects"
                        ? "Entity"
                        : kind === "parties"
                          ? "Kind"
                          : "Closure document"}
                    </th>
                  )}
                  <th scope="col" className="px-5 py-3">
                    Status
                  </th>
                  <th scope="col" className="px-5 py-3">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50">
                    <td className="px-5 py-3 font-medium text-slate-900">
                      {row.name}
                    </td>
                    {config.code && (
                      <td className="px-5 py-3 text-slate-600">{row.code}</td>
                    )}
                    {(kind === "projects" ||
                      kind === "parties" ||
                      kind === "document-types") && (
                      <td className="px-5 py-3 text-slate-600">
                        {kind === "projects"
                          ? row.entityName
                          : kind === "parties"
                            ? row.partyKind
                            : row.isClosureDocument
                              ? "Yes"
                              : "No"}
                      </td>
                    )}
                    <td className="px-5 py-3 text-slate-600">
                      {row.isActive ? "Active" : "Inactive"}
                    </td>
                    <td className="px-5 py-3 text-right">
                      <Link
                        className="font-medium text-teal-800 hover:underline"
                        href={`/admin/masters/${kind}?edit=${row.id}`}
                        aria-label={`Edit ${row.name}`}
                      >
                        Edit
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
