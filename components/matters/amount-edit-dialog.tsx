"use client";

import { useActionState } from "react";
import {
  updateMatterAmounts,
  type AmountFormState,
} from "@/app/(workspace)/claims/actions";
import {
  SelectField,
  TextAreaField,
  TextField,
} from "@/components/form-fields";
import { FormMessage, SubmitButton } from "@/components/matters/letter-fields";

const AMOUNT_FIELDS = [
  { value: "currentClaimedAmount", label: "Claimed amount" },
  { value: "approvedAmount", label: "Approved amount" },
  { value: "rejectedAmount", label: "Rejected amount" },
  { value: "settledAmount", label: "Settled amount" },
] as const;

const initialState: AmountFormState = {};

/** Amount revision form. The server always requires a reason and a fresh version. */
export function AmountEditDialog({ matterId }: { matterId: string }) {
  const [state, formAction, pending] = useActionState(
    updateMatterAmounts.bind(null, matterId),
    initialState,
  );

  return (
    <details className="rounded-xl border border-slate-200 bg-white">
      <summary className="cursor-pointer px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50">
        Edit amounts
      </summary>
      <form
        action={formAction}
        className="space-y-4 border-t border-slate-100 px-4 py-4"
      >
        <FormMessage message={state.message} />
        {state.saved && (
          <p
            className="rounded-lg bg-teal-50 px-3 py-2 text-sm text-teal-800"
            role="status"
          >
            Amount updated. The change is in the amount history.
          </p>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            id="amount-field"
            label="Amount to change"
            name="field"
            options={AMOUNT_FIELDS}
            required
          />
          <TextField
            defaultValue=""
            hint="₹ crore, up to 7 decimals."
            id="amount-value"
            inputMode="decimal"
            label="New value"
            name="valueCrore"
            placeholder="e.g. 12.5"
            required
          />
        </div>
        <TextAreaField
          className="min-h-20"
          id="amount-reason"
          label="Reason (required)"
          maxLength={2000}
          name="reason"
          required
        />
        <div className="flex justify-end">
          <SubmitButton label="Save revision" pending={pending} />
        </div>
      </form>
    </details>
  );
}
