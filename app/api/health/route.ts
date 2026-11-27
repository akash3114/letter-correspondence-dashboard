import { connection } from "next/server";

import { pingClamd, runHealthChecks } from "@/lib/health";
import { isDocumentStoreAvailable } from "@/lib/storage";

export async function GET() {
  await connection();

  const clamavHost = process.env.CLAMAV_HOST?.trim();
  const clamavPort = Number(process.env.CLAMAV_PORT ?? 3310);

  const { httpStatus, report } = await runHealthChecks({
    checkDatabase: async () => {
      // Imported lazily so a missing DATABASE_URL reports 503 instead of failing the route.
      const { db } = await import("@/lib/db");
      await db.$queryRaw`SELECT 1`;
    },
    checkClamav: clamavHost ? () => pingClamd(clamavHost, clamavPort) : null,
    checkDocuments: async () => {
      if (!isDocumentStoreAvailable()) {
        throw new Error("Document store sentinel (.healthcheck) is missing.");
      }
    },
    version: process.env.APP_VERSION,
    onError: (check, error) =>
      console.error(`Health check "${check}" failed:`, error),
  });

  return Response.json(report, {
    status: httpStatus,
    headers: { "Cache-Control": "no-store" },
  });
}
