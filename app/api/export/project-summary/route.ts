import type { NextRequest } from "next/server";
import { getProjectSummary, getProjectSummaryClaims } from "@/lib/analytics";
import { logAudit } from "@/lib/audit";
import { requireUser } from "@/lib/auth";
import { canViewDashboard } from "@/lib/authz";
import { parseDashboardFilters } from "@/lib/dashboard-filters";
import { buildProjectSummaryXlsx } from "@/lib/export/project-summary";

/**
 * GET /api/export/project-summary — filtered project financials as .xlsx.
 *
 * This route uses the dashboard's own `df_*` filter contract and the dashboard
 * capability, not the register export contract. The analytics query itself also
 * applies `scopeWhere`, so a permitted role can only export its own scope.
 */
export async function GET(request: NextRequest) {
  // Outside the try block: requireUser() signals unauthenticated users via a
  // framework redirect, which must not be swallowed as a 500.
  const user = await requireUser();
  if (!canViewDashboard(user)) {
    return Response.json(
      { error: "You do not have permission to export the project summary." },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    const params = request.nextUrl.searchParams;
    const filters = parseDashboardFilters(params);
    const [items, claims] = await Promise.all([
      getProjectSummary(user, filters),
      getProjectSummaryClaims(user, filters),
    ]);
    const body = buildProjectSummaryXlsx(items, claims);
    const fileName = `project-summary-${new Date().toISOString().slice(0, 10)}.xlsx`;

    const { db } = await import("@/lib/db");
    await db.$transaction(async (tx) => {
      await logAudit(tx, {
        userId: user.id,
        action: "dashboard.project_summary.export",
        entityType: "Matter",
        meta: {
          filters: {
            entity: filters.entity,
            project: filters.project,
            claimType: filters.claimType,
            status: filters.status,
            party: filters.party,
            dateFrom: filters.dateFrom,
            dateTo: filters.dateTo,
            q: filters.q,
            number: filters.number,
            ageDays: filters.ageDays,
          },
          rowCount: items.length,
          claimCount: claims.length,
          format: "xlsx",
        },
      });
    });

    return new Response(body as BodyInit, {
      headers: {
        "Cache-Control": "no-store",
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return Response.json(
      { error: "The project summary could not be exported. Please try again." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
