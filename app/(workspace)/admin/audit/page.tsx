import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import {
  PageHeader,
  PageLoading,
  secondaryButtonClasses,
} from "@/components/page-header";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/authz";
import { auditJsonToText, queryAuditEvents } from "@/lib/audit";

type RawSearchParams = Record<string, string | string[] | undefined>;

const PAGE_SIZE = 20;

const istTimeFormatter = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Kolkata",
});

function param(value: string | string[] | undefined): string | undefined {
  const raw = Array.isArray(value) ? value[0] : value;
  const trimmed = raw?.trim();
  return trimmed || undefined;
}

function parseDate(value: string | undefined): Date | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function dateInput(value: Date | undefined): string | undefined {
  return value ? value.toISOString().slice(0, 10) : undefined;
}

export default function AuditPage({
  searchParams,
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  return (
    <Suspense fallback={<PageLoading />}>
      <AuditLog searchParams={searchParams} />
    </Suspense>
  );
}

async function AuditLog({
  searchParams,
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  const user = await requireUser();
  if (user.role.key !== "SUPER_ADMIN" || !can(user, "view_audit")) {
    notFound();
  }

  const params = await searchParams;
  const filter = {
    action: param(params.action),
    entityType: param(params.entityType),
    userId: param(params.userId),
    from: parseDate(param(params.from)),
    to: parseDate(param(params.to)),
  };
  const page = Math.max(Number.parseInt(param(params.page) ?? "1", 10) || 1, 1);
  const { rows, total } = await queryAuditEvents({
    ...filter,
    skip: (page - 1) * PAGE_SIZE,
    take: PAGE_SIZE,
  });
  const totalPages = Math.max(Math.ceil(total / PAGE_SIZE), 1);

  const hrefFor = (pageNumber: number) => {
    const query = new URLSearchParams();
    if (filter.action) query.set("action", filter.action);
    if (filter.entityType) query.set("entityType", filter.entityType);
    if (filter.userId) query.set("userId", filter.userId);
    if (dateInput(filter.from)) query.set("from", dateInput(filter.from)!);
    if (dateInput(filter.to)) query.set("to", dateInput(filter.to)!);
    query.set("page", String(pageNumber));
    return `/admin/audit?${query.toString()}`;
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <PageHeader
        description="Read-only, append-only record of authentication, access, workflow and export events."
        eyebrow="Administration"
        title="Audit log"
      />

      <form
        className="grid gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:grid-cols-2 lg:grid-cols-3"
        method="get"
      >
        <label className="block text-sm font-medium text-slate-700">
          Action
          <input
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal"
            defaultValue={filter.action ?? ""}
            name="action"
            placeholder="workflow.transition"
            type="text"
          />
        </label>
        <label className="block text-sm font-medium text-slate-700">
          Entity type
          <input
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal"
            defaultValue={filter.entityType ?? ""}
            name="entityType"
            placeholder="Matter"
            type="text"
          />
        </label>
        <label className="block text-sm font-medium text-slate-700">
          User ID
          <input
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal"
            defaultValue={filter.userId ?? ""}
            name="userId"
            placeholder="UUID"
            type="text"
          />
        </label>
        <label className="block text-sm font-medium text-slate-700">
          From date
          <input
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal"
            defaultValue={dateInput(filter.from) ?? ""}
            name="from"
            type="date"
          />
        </label>
        <label className="block text-sm font-medium text-slate-700">
          To date
          <input
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal"
            defaultValue={dateInput(filter.to) ?? ""}
            name="to"
            type="date"
          />
        </label>
        <div className="flex items-end">
          <button className={secondaryButtonClasses} type="submit">
            Apply filters
          </button>
        </div>
      </form>

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="overflow-x-auto">
          <table aria-label="Audit log" className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs font-semibold tracking-wide text-slate-600">
              <tr className="border-b border-slate-200">
                <th className="px-4 py-3 whitespace-nowrap" scope="col">
                  Time (IST)
                </th>
                <th className="px-4 py-3" scope="col">
                  Actor
                </th>
                <th className="px-4 py-3" scope="col">
                  Action
                </th>
                <th className="px-4 py-3" scope="col">
                  Entity
                </th>
                <th className="px-4 py-3" scope="col">
                  Before
                </th>
                <th className="px-4 py-3" scope="col">
                  After
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.length === 0 ? (
                <tr>
                  <td
                    className="px-4 py-10 text-center text-slate-500"
                    colSpan={6}
                  >
                    No audit events match these filters.
                  </td>
                </tr>
              ) : (
                rows.map((row) => (
                  <tr className="align-top" key={row.id}>
                    <td className="px-4 py-3 text-xs whitespace-nowrap text-slate-600">
                      <time dateTime={row.at.toISOString()}>
                        {istTimeFormatter.format(row.at)}
                      </time>
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      {row.user?.displayName ?? row.userId ?? "System"}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-800">
                      {row.action}
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      {row.entityType}
                      {row.entityId ? (
                        <span className="block font-mono text-xs text-slate-400">
                          {row.entityId}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-4 py-3">
                      <pre className="max-w-xs overflow-x-auto text-xs whitespace-pre-wrap text-slate-600">
                        {auditJsonToText(row.before)}
                      </pre>
                    </td>
                    <td className="px-4 py-3">
                      <pre className="max-w-xs overflow-x-auto text-xs whitespace-pre-wrap text-slate-600">
                        {auditJsonToText(row.after)}
                      </pre>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3">
          <p aria-live="polite" className="text-xs text-slate-500">
            {total} event{total === 1 ? "" : "s"} · page {page} of {totalPages}
          </p>
          <div className="flex gap-2">
            {page > 1 ? (
              <Link className={secondaryButtonClasses} href={hrefFor(page - 1)}>
                Previous
              </Link>
            ) : null}
            {page < totalPages ? (
              <Link className={secondaryButtonClasses} href={hrefFor(page + 1)}>
                Next
              </Link>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
