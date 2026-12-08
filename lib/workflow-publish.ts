import {
  routingStageByKey,
  type WorkflowRouting,
} from "@/lib/workflow-routing";

/**
 * Pure publish-impact calculation. A claim continues when every step it is
 * currently waiting on still exists (stable stage key). It restarts when a
 * waiting step was removed or renamed internally.
 */

export type PublishClaim = {
  label: string;
  activeStageKeys: readonly string[];
};

export type PublishImpact = {
  continuing: string[];
  restarting: string[];
};

export function computePublishImpact(
  nextRouting: WorkflowRouting,
  claims: readonly PublishClaim[],
): PublishImpact {
  const continuing: string[] = [];
  const restarting: string[] = [];
  for (const claim of claims) {
    if (claim.activeStageKeys.length === 0) {
      continuing.push(claim.label);
      continue;
    }
    const allExist = claim.activeStageKeys.every((key) =>
      Boolean(routingStageByKey(nextRouting, key)),
    );
    if (allExist) continuing.push(claim.label);
    else restarting.push(claim.label);
  }
  return { continuing, restarting };
}
