"use server";

import { revalidatePath } from "next/cache";
import type { Action } from "@/generated/prisma/client";
import { requireUser } from "@/lib/auth";
import { ACTIONS } from "@/lib/authz";
import { executeTransition } from "@/lib/workflow";

export type WorkflowFormState = { message?: string };

/**
 * Server-side entry point for workflow forms. FormData is untrusted: the
 * action key is validated against the enum, and all authorization, scoping and
 * business rules are re-evaluated by the workflow engine.
 */
export async function executeMatterTransition(
  matterId: string,
  previous: WorkflowFormState,
  formData: FormData,
): Promise<WorkflowFormState> {
  void previous;
  const user = await requireUser();

  const rawAction = String(formData.get("actionKey") ?? "");
  if (!ACTIONS.includes(rawAction as Action)) {
    return { message: "Unknown workflow action." };
  }
  const actionKey = rawAction as Action;
  const remarks = String(formData.get("remarks") ?? "");
  const documentId = String(formData.get("documentId") ?? "");
  const supportDocumentId = String(formData.get("supportDocumentId") ?? "");
  const taskId = String(formData.get("taskId") ?? "");
  const stageId = String(formData.get("stageId") ?? "");

  try {
    const result = await executeTransition(user, matterId, actionKey, {
      remarks,
      documentId,
      supportDocumentId,
      ...(taskId ? { taskId } : {}),
      ...(stageId ? { stageId } : {}),
    });
    if (!result.ok) return { message: result.message };
    revalidatePath(`/claims/${matterId}`);
    if (result.pending) {
      const remaining = result.approvalsRemaining ?? 1;
      return {
        message: `Approval recorded. Waiting for ${remaining} more approver${remaining === 1 ? "" : "s"}.`,
      };
    }
    return {};
  } catch {
    return {
      message: "The transition could not be completed. Please try again.",
    };
  }
}
