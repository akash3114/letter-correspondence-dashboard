import Link from "next/link";
import { Suspense } from "react";
import { ArrowLeft, Plus } from "lucide-react";
import { notFound } from "next/navigation";
import {
  PageHeader,
  PageLoading,
  primaryButtonClasses,
} from "@/components/page-header";
import {
  ConfigEditor,
  type ConfigKind,
  type ConfigOption,
} from "@/components/workflow/config-editor";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/authz";

const kinds: readonly ConfigKind[] = [
  "statuses",
  "transitions",
  "ageing-buckets",
  "approval-targets",
  "conditions",
];

function isConfigKind(value: string): value is ConfigKind {
  return kinds.includes(value as ConfigKind);
}

type Props = {
  params: Promise<{ kind: string }>;
  searchParams: Promise<{ edit?: string; new?: string; saved?: string }>;
};

export default function WorkflowEditorPage(props: Props) {
  return (
    <Suspense fallback={<PageLoading />}>
      <WorkflowEditor {...props} />
    </Suspense>
  );
}

async function WorkflowEditor({ params, searchParams }: Props) {
  const [{ kind }, query] = await Promise.all([params, searchParams]);
  if (!isConfigKind(kind)) notFound();
  const user = await requireUser();
  if (user.role.key !== "SUPER_ADMIN" || !can(user, "configure")) notFound();

  const { db } = await import("@/lib/db");
  const [
    rows,
    statusRows,
    roleRows,
    projectRows,
    documentTypeRows,
    departmentRows,
    customRoleRows,
    userRows,
    transitionRows,
  ] = await Promise.all([
    loadRows(kind),
    db.status.findMany({
      orderBy: { sortOrder: "asc" },
      select: { id: true, name: true },
    }),
    db.role.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    db.project.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    db.documentType.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    db.department.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    db.customRole.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    db.user.findMany({
      orderBy: { displayName: "asc" },
      select: { id: true, displayName: true },
    }),
    db.statusTransition.findMany({
      orderBy: { label: "asc" },
      select: { id: true, label: true },
    }),
  ]);

  const record = query.edit
    ? rows.find((row) => row.id === query.edit)
    : undefined;
  if (query.edit && !record) notFound();
  const showForm = query.new === "1" || Boolean(record);

  const toOptions = (items: { id: string; name: string }[]): ConfigOption[] =>
    items.map((item) => ({ value: item.id, label: item.name }));

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <Link
        className="inline-flex items-center gap-2 text-sm font-medium text-teal-800 hover:underline"
        href="/admin/workflow/advanced"
      >
        <ArrowLeft aria-hidden="true" size={16} /> Advanced settings
      </Link>
      <PageHeader
        title={`Advanced: ${kind.replace("-", " ")}`}
        description="Super Admin only. These raw rules are outside the guided editor. Changes take effect immediately; publish an immutable version for dynamic approvals."
        actions={
          !showForm && (
            <Link
              className={primaryButtonClasses}
              href={`/admin/workflow/${kind}?new=1`}
            >
              <Plus aria-hidden="true" size={16} /> Add {kind.replace("-", " ")}
            </Link>
          )
        }
      />
      <p className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
        <strong>Warning:</strong> You opened an advanced screen. Changes here
        are not part of the guided editor.
      </p>
      {query.saved === "1" && (
        <p
          className="rounded-lg border border-teal-200 bg-teal-50 p-3 text-sm text-teal-900"
          role="status"
        >
          Changes saved.
        </p>
      )}
      {showForm && (
        <ConfigEditor
          key={`${kind}-${record?.id ?? "new"}`}
          kind={kind}
          options={{
            statuses: toOptions(statusRows),
            roles: toOptions(roleRows),
            projects: toOptions(projectRows),
            documentTypes: toOptions(documentTypeRows),
            departments: toOptions(departmentRows),
            customRoles: toOptions(customRoleRows),
            users: userRows.map((item) => ({
              value: item.id,
              label: item.displayName,
            })),
            transitions: transitionRows.map((item) => ({
              value: item.id,
              label: item.label,
            })),
          }}
          record={record}
        />
      )}
      <section
        aria-labelledby="records-heading"
        className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"
      >
        <div className="flex items-center justify-between gap-4 border-b border-slate-200 px-5 py-4">
          <h2 className="font-semibold text-slate-950" id="records-heading">
            All {kind.replace("-", " ")}
          </h2>
          <span className="text-sm text-slate-600">{rows.length} records</span>
        </div>
        {rows.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-slate-600">
            No records yet. Add one to get started.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[32rem] text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-5 py-3" scope="col">
                    Summary
                  </th>
                  <th className="px-5 py-3" scope="col">
                    Detail
                  </th>
                  <th className="px-5 py-3" scope="col">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((row) => (
                  <tr className="hover:bg-slate-50" key={row.id}>
                    <td className="px-5 py-3 font-medium text-slate-900">
                      {row.name ?? row.label ?? row.kind ?? row.id}
                    </td>
                    <td className="px-5 py-3 text-slate-600">
                      {Object.entries(row)
                        .filter(
                          ([key]) =>
                            key !== "id" && key !== "name" && key !== "label",
                        )
                        .map(([key, value]) => `${key}: ${value}`)
                        .join(" · ")}
                    </td>
                    <td className="px-5 py-3 text-right">
                      <Link
                        aria-label={`Edit ${row.name ?? row.id}`}
                        className="font-medium text-teal-800 hover:underline"
                        href={`/admin/workflow/${kind}?edit=${row.id}`}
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

async function loadRows(kind: ConfigKind): Promise<Record<string, string>[]> {
  const { db } = await import("@/lib/db");
  if (kind === "statuses") {
    return (
      await db.status.findMany({
        orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      })
    ).map((row) => ({
      id: row.id,
      name: row.name,
      category: row.category,
      isInitial: String(row.isInitial),
      isActive: String(row.isActive),
      sortOrder: String(row.sortOrder),
    }));
  }
  if (kind === "transitions") {
    return (
      await db.statusTransition.findMany({
        orderBy: [{ label: "asc" }],
        include: { allowedRoles: { select: { id: true } } },
      })
    ).map((row) => ({
      id: row.id,
      label: row.label,
      fromStatusId: row.fromStatusId,
      toStatusId: row.toStatusId,
      actionKey: row.actionKey,
      approvalMode: row.approvalMode,
      roleIds: row.allowedRoles.map((role) => role.id).join(","),
      requiresRemarks: String(row.requiresRemarks),
      requiresClosureDocument: String(row.requiresClosureDocument),
      requiresSupportingDocument: String(row.requiresSupportingDocument),
      isActive: String(row.isActive),
    }));
  }
  if (kind === "ageing-buckets") {
    return (
      await db.ageingBucket.findMany({ orderBy: [{ sortOrder: "asc" }] })
    ).map((row) => ({
      id: row.id,
      label: row.label,
      minDays: String(row.minDays),
      maxDays: row.maxDays === null ? "" : String(row.maxDays),
      sortOrder: String(row.sortOrder),
    }));
  }
  if (kind === "approval-targets") {
    return (
      await db.workflowApprovalTarget.findMany({ orderBy: [{ kind: "asc" }] })
    ).map((row) => ({
      id: row.id,
      kind: row.kind,
      transitionId: row.transitionId,
      systemRoleId: row.systemRoleId ?? "",
      customRoleId: row.customRoleId ?? "",
      departmentId: row.departmentId ?? "",
      userId: row.userId ?? "",
      isActive: String(row.isActive),
    }));
  }
  return (
    await db.workflowCondition.findMany({ orderBy: [{ transitionId: "asc" }] })
  ).map((row) => ({
    id: row.id,
    transitionId: row.transitionId,
    projectId: row.projectId ?? "",
    documentTypeId: row.documentTypeId ?? "",
    isActive: String(row.isActive),
  }));
}
