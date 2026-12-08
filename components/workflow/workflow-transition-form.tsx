"use client";

import { useActionState } from "react";
import type { Action } from "@/generated/prisma/browser";
import {
  executeMatterTransition,
  type WorkflowFormState,
} from "@/app/(workspace)/claims/workflow-actions";
import { primaryButtonClasses } from "@/components/page-header";

const initialState: WorkflowFormState = {};

export function WorkflowTransitionForm({
  actionKey,
  closureDocuments = [],
  label,
  matterId,
  requiresClosureDocument,
  requiresSupportingDocument = false,
  requiresRemarks,
  supportingDocuments = [],
  taskId,
  stageId,
  stageName,
  assigneeMode,
  approvalProgress,
}: {
  actionKey: Action;
  closureDocuments?: { id: string; label: string }[];
  label: string;
  matterId: string;
  requiresClosureDocument: boolean;
  requiresRemarks: boolean;
  requiresSupportingDocument?: boolean;
  supportingDocuments?: { id: string; label: string }[];
  taskId?: string;
  stageId?: string;
  stageName?: string;
  assigneeMode?: "SEQUENTIAL" | "PARALLEL";
  approvalProgress?: { approved: number; required: number };
}) {
  const [state, formAction, pending] = useActionState(
    (previous: WorkflowFormState, formData: FormData) =>
      executeMatterTransition(matterId, previous, formData),
    initialState,
  );
  const fieldSuffix = taskId ?? stageId ?? "legacy";

  return (
    <form
      action={formAction}
      className="space-y-3 rounded-lg border border-slate-200 p-4"
    >
      <input name="actionKey" type="hidden" value={actionKey} />
      {taskId ? <input name="taskId" type="hidden" value={taskId} /> : null}
      {stageId ? <input name="stageId" type="hidden" value={stageId} /> : null}
      {(stageName || approvalProgress) && (
        <p className="text-xs text-slate-500">
          {stageName ? <span className="font-medium">{stageName}</span> : null}
          {assigneeMode
            ? ` · ${assigneeMode === "SEQUENTIAL" ? "one after another" : "at the same time"}`
            : null}
          {approvalProgress
            ? ` · ${approvalProgress.approved} of ${approvalProgress.required} approvals`
            : null}
        </p>
      )}
      <div>
        <label
          className="block text-sm font-medium text-slate-800"
          htmlFor={`remarks-${actionKey}-${fieldSuffix}`}
        >
          Remarks {requiresRemarks ? <span aria-hidden="true">*</span> : null}
        </label>
        <textarea
          className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          id={`remarks-${actionKey}-${fieldSuffix}`}
          name="remarks"
          required={requiresRemarks}
          rows={3}
        />
      </div>
      {requiresClosureDocument && (
        <div>
          <label
            className="block text-sm font-medium text-slate-800"
            htmlFor={`document-${actionKey}-${fieldSuffix}`}
          >
            Closure document <span aria-hidden="true">*</span>
          </label>
          <select
            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            defaultValue=""
            id={`document-${actionKey}-${fieldSuffix}`}
            name="documentId"
            required
          >
            <option disabled value="">
              Select a closure document
            </option>
            {closureDocuments.map((document) => (
              <option key={document.id} value={document.id}>
                {document.label}
              </option>
            ))}
          </select>
        </div>
      )}
      {requiresSupportingDocument && (
        <div>
          <label
            className="block text-sm font-medium text-slate-800"
            htmlFor={`support-${actionKey}-${fieldSuffix}`}
          >
            Supporting document <span aria-hidden="true">*</span>
          </label>
          <select
            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            defaultValue=""
            id={`support-${actionKey}-${fieldSuffix}`}
            name="supportDocumentId"
            required
          >
            <option disabled value="">
              Select a clean document on this claim
            </option>
            {supportingDocuments.map((document) => (
              <option key={document.id} value={document.id}>
                {document.label}
              </option>
            ))}
          </select>
        </div>
      )}
      {state.message && (
        <p aria-live="polite" className="text-sm text-red-700" role="alert">
          {state.message}
        </p>
      )}
      <button className={primaryButtonClasses} disabled={pending} type="submit">
        {pending ? "Working…" : label}
      </button>
    </form>
  );
}
