import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PageHeader, PageLoading } from "@/components/page-header";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/authz";
import {
  validateTransitionConfiguration,
  type WorkflowAction,
} from "@/lib/workflow";

export default function WorkflowPage() {
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <PageHeader
        eyebrow="Administration"
        title="Workflow configuration"
        description="The active transition matrix used by the workflow engine. This view is read-only; changes belong in master data with configuration validation."
      />
      <Suspense fallback={<PageLoading />}>
        <WorkflowMatrix />
      </Suspense>
    </div>
  );
}

async function WorkflowMatrix() {
  const user = await requireUser();
  if (user.role.key !== "SUPER_ADMIN" || !can(user, "configure")) notFound();

  const { db } = await import("@/lib/db");
  const [statuses, transitions] = await Promise.all([
    db.status.findMany({
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: {
        id: true,
        name: true,
        category: true,
        isInitial: true,
        isActive: true,
      },
    }),
    db.statusTransition.findMany({
      orderBy: [{ fromStatusId: "asc" }, { label: "asc" }],
      include: {
        fromStatus: { select: { name: true } },
        toStatus: { select: { name: true } },
        allowedRoles: {
          select: { name: true },
          orderBy: { name: "asc" },
        },
      },
    }),
  ]);

  const messages = validateTransitionConfiguration(
    transitions.map((transition) => ({
      fromStatusId: transition.fromStatusId,
      toStatusId: transition.toStatusId,
      actionKey: transition.actionKey,
      isActive: transition.isActive,
    })),
    statuses,
  );
  const errors = messages.filter((message) => !message.startsWith("Warning:"));
  const warnings = messages.filter((message) => message.startsWith("Warning:"));

  return (
    <div className="space-y-6">
      {(errors.length > 0 || warnings.length > 0) && (
        <section
          aria-label="Configuration checks"
          className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm"
        >
          <h2 className="font-semibold text-amber-900">Configuration checks</h2>
          {errors.length > 0 && (
            <ul className="mt-2 list-disc space-y-1 pl-5 text-red-800">
              {errors.map((message) => (
                <li key={message}>{message}</li>
              ))}
            </ul>
          )}
          {warnings.length > 0 && (
            <ul className="mt-2 list-disc space-y-1 pl-5 text-amber-900">
              {warnings.map((message) => (
                <li key={message}>{message}</li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section
        aria-labelledby="transition-matrix"
        className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"
      >
        <div className="border-b border-slate-200 px-5 py-4">
          <h2
            className="text-base font-semibold text-slate-950"
            id="transition-matrix"
          >
            Transition matrix
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            {transitions.length} configured transition
            {transitions.length === 1 ? "" : "s"} across {statuses.length}{" "}
            status
            {statuses.length === 1 ? "" : "es"}.
          </p>
        </div>
        {transitions.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-slate-500">
            No transitions are configured yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[52rem] text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold tracking-wide text-slate-500 uppercase">
                <tr>
                  <th className="px-4 py-3" scope="col">
                    From
                  </th>
                  <th className="px-4 py-3" scope="col">
                    To
                  </th>
                  <th className="px-4 py-3" scope="col">
                    Action / label
                  </th>
                  <th className="px-4 py-3" scope="col">
                    Roles
                  </th>
                  <th className="px-4 py-3" scope="col">
                    Rules
                  </th>
                  <th className="px-4 py-3" scope="col">
                    Active
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {transitions.map((transition) => (
                  <tr
                    className="align-top hover:bg-slate-50/70"
                    key={transition.id}
                  >
                    <td className="px-4 py-3 font-medium text-slate-900">
                      {transition.fromStatus.name}
                    </td>
                    <td className="px-4 py-3 text-slate-800">
                      {transition.toStatus.name}
                    </td>
                    <td className="px-4 py-3">
                      <code className="text-xs text-teal-800">
                        {transition.actionKey}
                      </code>
                      <span className="block text-slate-600">
                        {transition.label}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {transition.allowedRoles
                        .map((role) => role.name)
                        .join(", ") || "—"}
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      <Rules
                        requiresRemarks={transition.requiresRemarks}
                        requiresClosureDocument={
                          transition.requiresClosureDocument
                        }
                      />
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {transition.isActive ? "Yes" : "No"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section
        aria-labelledby="status-matrix"
        className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"
      >
        <h2
          className="border-b border-slate-200 px-5 py-4 text-base font-semibold text-slate-950"
          id="status-matrix"
        >
          Statuses
        </h2>
        <ul className="divide-y divide-slate-100">
          {statuses.map((status) => (
            <li
              className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm"
              key={status.id}
            >
              <span className="font-medium text-slate-900">{status.name}</span>
              <span className="text-slate-600">
                {status.category}
                {status.isInitial ? " · initial" : ""}
                {status.isActive ? "" : " · inactive"}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function Rules({
  requiresRemarks,
  requiresClosureDocument,
}: Pick<WorkflowAction, "requiresRemarks" | "requiresClosureDocument">) {
  const rules = [
    requiresRemarks ? "Remarks" : null,
    requiresClosureDocument ? "Closure document" : null,
  ].filter((rule): rule is string => rule !== null);
  return <>{rules.length > 0 ? rules.join(" · ") : "None"}</>;
}
