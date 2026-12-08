"use client";

import { useActionState } from "react";
import {
  reviseMatterAmount,
  type AmountFormState,
} from "@/app/(workspace)/claims/actions";
import {
  SelectField,
  TextAreaField,
  TextField,
} from "@/components/form-fields";
import { SubmitButton } from "@/components/matters/letter-fields";

const initialState: AmountFormState = {};

const amountFields = [
  { value: "currentClaimedAmount", label: "Current claimed amount" },
  { value: "approvedAmount", label: "Approved amount" },
  { value: "rejectedAmount", label: "Rejected amount" },
  { value: "settledAmount", label: "Settled amount" },
];

export function AmountRevisionForm({ matterId }: { matterId: string }) {
  const [state, formAction, pending] = useActionState(
    reviseMatterAmount,
    initialState,
  );

  return (
    <form
      action={formAction}
      className="space-y-5 rounded-2xl border border-slate-200 bg-white px-6 py-5 shadow-sm"
    >
      <input name="matterId" type="hidden" value={matterId} />
      <div>
        <h2 className="text-base font-semibold text-slate-900">Edit amounts</h2>
        <p className="mt-1 text-sm text-slate-500">
          Every change needs a reason and is recorded in the amount history.
        </p>
      </div>
      <div className="grid gap-5 sm:grid-cols-2">
        <SelectField
          id="amount-field"
          label="Amount to revise"
          name="field"
          options={amountFields}
          required
        />
        <TextField
          hint="₹ crore, up to 7 decimal places."
          id="amount-value"
          inputMode="decimal"
          label="New value (₹ crore)"
          name="valueCrore"
          placeholder="e.g. 12.5"
          required
        />
      </div>
      <TextAreaField
        className="min-h-20"
        id="amount-reason"
        label="Reason for revision"
        maxLength={2000}
        name="reason"
        required
      />
      {state.message && (
        <p className="text-sm text-rose-700" role="alert">
          {state.message}
        </p>
      )}
      {state.saved && (
        <p className="text-sm text-teal-800" role="status">
          Amount saved.
        </p>
      )}
      <div className="flex justify-end">
        <SubmitButton label="Save revision" pending={pending} />
      </div>
    </form>
  );
}
