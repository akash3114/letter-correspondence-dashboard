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
}: {
  actionKey: Action;
  closureDocuments?: { id: string; label: string }[];
  label: string;
  matterId: string;
  requiresClosureDocument: boolean;
  requiresRemarks: boolean;
  requiresSupportingDocument?: boolean;
  supportingDocuments?: { id: string; label: string }[];
}) {
  const [state, formAction, pending] = useActionState(
    (previous: WorkflowFormState, formData: FormData) =>
      executeMatterTransition(matterId, previous, formData),
    initialState,
  );

  return (
    <form
      action={formAction}
      className="space-y-3 rounded-lg border border-slate-200 p-4"
    >
      <input name="actionKey" type="hidden" value={actionKey} />
      <div>
        <label
          className="block text-sm font-medium text-slate-800"
          htmlFor={`remarks-${actionKey}`}
        >
          Remarks {requiresRemarks ? <span aria-hidden="true">*</span> : null}
        </label>
        <textarea
          className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          id={`remarks-${actionKey}`}
          name="remarks"
          required={requiresRemarks}
          rows={3}
        />
      </div>
      {requiresClosureDocument && (
        <div>
          <label
            className="block text-sm font-medium text-slate-800"
            htmlFor={`document-${actionKey}`}
          >
            Closure document <span aria-hidden="true">*</span>
          </label>
          <select
            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            defaultValue=""
            id={`document-${actionKey}`}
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
            htmlFor={`support-${actionKey}`}
          >
            Supporting document <span aria-hidden="true">*</span>
          </label>
          <select
            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            defaultValue=""
            id={`support-${actionKey}`}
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
