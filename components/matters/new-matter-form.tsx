"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import {
  createClaimWithLetters,
  type FormState,
} from "@/app/(workspace)/claims/actions";
import {
  SelectField,
  TextAreaField,
  TextField,
} from "@/components/form-fields";
import {
  FormMessage,
  FormSection,
  LetterFields,
  LetterFilesField,
  SubmitButton,
  textValue,
} from "@/components/matters/letter-fields";
import type { MatterFormOptions } from "@/lib/matters";
import { convertCroreToRupees, formatRupeesAsCroreInput } from "@/lib/money";

const initialState: FormState = {};
const MAX_LETTERS = 10;

export function NewMatterForm({ options }: { options: MatterFormOptions }) {
  const [state, formAction, pending] = useActionState(
    createClaimWithLetters,
    initialState,
  );
  const [letterCount, setLetterCount] = useState(1);
  const errors = state.fieldErrors;
  const values = state.values;
  const letterIndexes = Array.from({ length: letterCount }, (_, i) => i);
  const [claimedAmount, setClaimedAmount] = useState(
    textValue(values, "claimedAmountCrore") ??
      textValue(values, "initialClaimedAmountCrore") ??
      "",
  );
  const [receivedAmount, setReceivedAmount] = useState(
    textValue(values, "receivedAmountCrore") ?? "",
  );

  // Balance claimed is derived in the browser only; it is never posted or
  // stored. Invalid/incomplete input shows a placeholder until it is editable.
  function balanceClaimed(): { value: string; invalid: boolean } {
    try {
      const claimed = convertCroreToRupees(claimedAmount);
      const received = receivedAmount.trim()
        ? convertCroreToRupees(receivedAmount)
        : BigInt(0);
      const balance = claimed - received;
      if (balance < BigInt(0)) {
        return { value: "0", invalid: true };
      }
      return { value: formatRupeesAsCroreInput(balance), invalid: false };
    } catch {
      return { value: "—", invalid: false };
    }
  }
  const balance = balanceClaimed();

  return (
    <form action={formAction} className="space-y-6">
      <FormMessage formError={errors?.form} message={state.message} />

      <FormSection
        description="The project claim or notice recorded here. Saved once; every later document is added under it."
        title="Claim details"
      >
        <div className="grid gap-5 sm:grid-cols-2">
          <SelectField
            defaultValue={textValue(values, "projectId")}
            error={errors?.projectId}
            id="projectId"
            label="Project"
            name="projectId"
            options={options.projects}
            required
          />
          <SelectField
            defaultValue={textValue(values, "claimTypeId")}
            error={errors?.claimTypeId}
            hint="Change of Scope, court order, GST, vendor claim…"
            id="claimTypeId"
            label="Claim type"
            name="claimTypeId"
            options={options.claimTypes}
            required
          />
          <div className="sm:col-span-2">
            <TextField
              defaultValue={textValue(values, "subject")}
              error={errors?.subject}
              hint="e.g. COS for construction of service road at Km 12+300"
              id="subject"
              label="Claim subject"
              maxLength={500}
              name="subject"
              required
            />
          </div>
          <SelectField
            defaultValue={textValue(values, "raisedById")}
            error={errors?.raisedById}
            id="raisedById"
            label="Raised by"
            name="raisedById"
            options={options.parties}
            required
          />
          <SelectField
            defaultValue={textValue(values, "raisedAgainstId")}
            error={errors?.raisedAgainstId}
            id="raisedAgainstId"
            label="Raised against"
            name="raisedAgainstId"
            options={options.parties}
            required
          />
          <TextField
            error={
              errors?.claimedAmountCrore ?? errors?.initialClaimedAmountCrore
            }
            hint="₹ crore excl. GST, up to 7 decimals."
            id="claimedAmountCrore"
            inputMode="decimal"
            label="Claimed amount (₹ crore)"
            name="claimedAmountCrore"
            onChange={(event) => setClaimedAmount(event.target.value)}
            placeholder="e.g. 12.5"
            required
            value={claimedAmount}
          />
          <TextField
            defaultValue={textValue(values, "approvedAmountCrore")}
            error={errors?.approvedAmountCrore}
            hint="Optional. Approved claim, in ₹ crore excl. GST."
            id="approvedAmountCrore"
            inputMode="decimal"
            label="Approved claim (₹ crore)"
            name="approvedAmountCrore"
            placeholder="e.g. 10"
          />
          <TextField
            error={errors?.receivedAmountCrore}
            hint="Optional. Amount received against this claim, in ₹ crore."
            id="receivedAmountCrore"
            inputMode="decimal"
            label="Received claim (₹ crore)"
            name="receivedAmountCrore"
            onChange={(event) => setReceivedAmount(event.target.value)}
            placeholder="e.g. 2.5"
            value={receivedAmount}
          />
          <div className="sm:col-span-2">
            <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">
              <span className="font-medium text-slate-800">
                Balance claimed (₹ crore)
              </span>
              <span aria-live="polite" className="ml-2 tabular-nums">
                {balance.value}
              </span>
              <span
                className={
                  balance.invalid
                    ? "ml-2 text-xs font-medium text-rose-700"
                    : "ml-2 text-xs text-slate-500"
                }
                role={balance.invalid ? "alert" : undefined}
              >
                {balance.invalid
                  ? "Received claim cannot exceed claimed amount."
                  : "Claimed minus received. Calculated automatically."}
              </span>
            </p>
          </div>
          <div className="sm:col-span-2">
            <TextAreaField
              defaultValue={textValue(values, "description")}
              error={errors?.description}
              id="description"
              label="Description"
              maxLength={10000}
              name="description"
            />
          </div>
          <div className="sm:col-span-2">
            <TextAreaField
              className="min-h-20"
              defaultValue={textValue(values, "remarks")}
              error={errors?.remarks}
              id="remarks"
              label="Claim remarks"
              maxLength={4000}
              name="remarks"
            />
          </div>
        </div>
      </FormSection>

      {letterIndexes.map((index) => {
        const prefix = `letters.${index}.`;

        return (
          <FormSection
            description={
              index === 0
                ? "The document that started this claim, with its reference number and scanned attachment."
                : "Another document that belongs to this claim. Add as many as you need now; you can also add documents later from the claim page."
            }
            key={index}
            title={letterCount === 1 ? "Document" : `Document ${index + 1}`}
          >
            <LetterFields
              errorPrefix={prefix}
              errors={errors}
              fieldPrefix={prefix}
              letterTypes={options.letterTypes}
              parties={options.parties}
              values={values}
            />
            <LetterFilesField
              error={errors?.[`files.${index}`]}
              name={`files.${index}`}
            />
          </FormSection>
        );
      })}

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-dashed border-indigo-300 bg-indigo-50/70 px-4 py-3">
        <p className="text-xs leading-5 text-indigo-900/80">
          {letterCount === 1
            ? "Did this claim start with more than one document? Add them all now."
            : `${letterCount} documents will be saved with this claim.`}
        </p>
        <div className="flex items-center gap-2">
          {letterCount > 1 && (
            <button
              className="inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-slate-600 transition hover:bg-white hover:text-rose-700"
              onClick={() => setLetterCount((count) => Math.max(1, count - 1))}
              type="button"
            >
              <Trash2 aria-hidden="true" size={15} />
              Remove last
            </button>
          )}
          <button
            className="inline-flex h-9 items-center gap-2 rounded-lg bg-indigo-600 px-3.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-indigo-300"
            disabled={letterCount >= MAX_LETTERS}
            onClick={() =>
              setLetterCount((count) => Math.min(MAX_LETTERS, count + 1))
            }
            type="button"
          >
            <Plus aria-hidden="true" size={16} />
            Add another document
          </button>
        </div>
      </div>

      <input name="letterCount" type="hidden" value={letterCount} />
      <div className="flex items-center justify-end gap-3">
        <Link
          className="inline-flex h-10 items-center rounded-lg px-4 text-sm font-medium text-slate-600 hover:bg-slate-100"
          href="/register"
        >
          Cancel
        </Link>
        <SubmitButton label="Create claim" pending={pending} />
      </div>
    </form>
  );
}
