import { TransitionDialog } from "@/components/matters/transition-dialog";
import type { WorkflowAction } from "@/lib/workflow";

/** Available transition buttons plus their inline, server-action-backed dialogs. */
export function WorkflowPanel({
  actions,
  closureDocuments,
  matterId,
}: {
  actions: readonly WorkflowAction[];
  closureDocuments: readonly { value: string; label: string }[];
  matterId: string;
}) {
  if (actions.length === 0) {
    return (
      <p className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-500">
        No workflow transitions are available to you for this claim.
      </p>
    );
  }

  return (
    <div className="flex flex-wrap items-start gap-3">
      {actions.map((action) => (
        <TransitionDialog
          action={action}
          closureDocuments={closureDocuments}
          key={action.actionKey}
          matterId={matterId}
        />
      ))}
    </div>
  );
}
