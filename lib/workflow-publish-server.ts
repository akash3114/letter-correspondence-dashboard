import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import {
  computePublishImpact,
  type PublishImpact,
} from "@/lib/workflow-publish";
import type { WorkflowRouting } from "@/lib/workflow-routing";

/**
 * Read-only publish-impact query shared by the preview Server Action and the
 * publish transaction. It selects no raw identifiers for the UI; labels are
 * claim numbers and subjects.
 */
export async function loadPublishImpact(
  client: Prisma.TransactionClient,
  routing: WorkflowRouting,
): Promise<PublishImpact> {
  const matters = await client.matter.findMany({
    where: { status: { category: "OPEN" } },
    select: {
      number: true,
      subject: true,
      routingInstance: {
        select: {
          tokens: {
            where: { status: { in: ["ACTIVE", "WAITING"] } },
            select: { stageKey: true },
          },
        },
      },
    },
    orderBy: { number: "asc" },
  });
  return computePublishImpact(
    routing,
    matters.map((matter) => ({
      label: `${matter.number} — ${matter.subject}`,
      activeStageKeys: (matter.routingInstance?.tokens ?? []).map(
        (token) => token.stageKey,
      ),
    })),
  );
}
