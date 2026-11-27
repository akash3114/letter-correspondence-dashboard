"use client";

import { useActionState } from "react";
import {
  executeWorkflowAction,
  type WorkflowFormState,
} from "@/app/(workspace)/claims/actions";
import { SelectField, TextAreaField } from "@/components/form-fields";
import { FormMessage, SubmitButton } from "@/components/matters/letter-fields";
import type { WorkflowAction } from "@/lib/workflow";

const initialState: WorkflowFormState = {};

/** One transition: remarks and a closure document are shown only when required. */
export function TransitionDialog({
  action,
  closureDocuments,
  matterId,
}: {
  action: WorkflowAction;
  closureDocuments: readonly { value: string; label: string }[];
  matterId: string;
}) {
  const [state, formAction, pending] = useActionState(
    executeWorkflowAction.bind(null, matterId, action.actionKey),
    initialState,
  );

  return (
    <details className="rounded-xl border border-teal-200 bg-teal-50/40">
      <summary className="cursor-pointer px-4 py-2.5 text-sm font-medium text-teal-900 hover:bg-teal-50">
        {action.label}
      </summary>
      <form
        action={formAction}
        className="space-y-4 border-t border-teal-100 px-4 py-4"
      >
        <FormMessage message={state.message} />
        <input name="actionKey" type="hidden" value={action.actionKey} />
        {action.requiresRemarks && (
          <TextAreaField
            className="min-h-20"
            id={`remarks-${action.actionKey}`}
            label="Remarks (required)"
            maxLength={4000}
            name="remarks"
            required
          />
        )}
        {action.requiresClosureDocument && (
          <SelectField
            id={`document-${action.actionKey}`}
            label="Closure document (required)"
            name="documentId"
            options={closureDocuments}
            required
          />
        )}
        <div className="flex justify-end">
          <SubmitButton label={action.label} pending={pending} />
        </div>
      </form>
    </details>
  );
}
