"use client";

import Link from "next/link";
import { useActionState } from "react";
import {
  addLetterToMatter,
  type FormState,
} from "@/app/(workspace)/claims/actions";
import {
  FormMessage,
  FormSection,
  LetterFields,
  LetterFilesField,
  SubmitButton,
} from "@/components/matters/letter-fields";
import type { Option } from "@/lib/matters";

export type EarlierLetter = {
  id: string;
  referenceNo: string;
  letterDate: string;
  subject: string;
  letterType: string;
};

const initialState: FormState = {};

export function AddLetterForm({
  earlierLetters,
  letterTypes,
  matterId,
  parties,
}: {
  earlierLetters: readonly EarlierLetter[];
  letterTypes: readonly Option[];
  matterId: string;
  parties: readonly Option[];
}) {
  const [state, formAction, pending] = useActionState(
    addLetterToMatter.bind(null, matterId),
    initialState,
  );
  const errors = state.fieldErrors;
  const selectedReferences = new Set(
    state.values?.referencedCorrespondenceIds ?? [],
  );
  const referenceError = errors?.referencedCorrespondenceIds;

  return (
    <form action={formAction} className="space-y-6">
      <FormMessage formError={errors?.form} message={state.message} />

      <FormSection
        description="Tick every earlier document in this claim that the new document replies to or mentions."
        title="Refers to"
      >
        <fieldset
          aria-describedby={referenceError ? "references-error" : undefined}
        >
          <legend className="sr-only">Earlier documents referenced</legend>
          <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">
            {earlierLetters.map((letter) => (
              <li key={letter.id}>
                <label className="flex cursor-pointer items-start gap-3 px-4 py-3 hover:bg-slate-50">
                  <input
                    className="mt-1 size-4 accent-teal-700"
                    defaultChecked={selectedReferences.has(letter.id)}
                    name="referencedCorrespondenceIds"
                    type="checkbox"
                    value={letter.id}
                  />
                  <span className="min-w-0 text-sm">
                    <span className="font-mono font-semibold text-slate-900">
                      {letter.referenceNo}
                    </span>
                    <span className="ml-2 text-xs text-slate-500">
                      {letter.letterDate} · {letter.letterType}
                    </span>
                    <span className="block truncate text-slate-600">
                      {letter.subject}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          {referenceError && (
            <p
              className="mt-1.5 text-xs text-rose-700"
              id="references-error"
              role="alert"
            >
              {referenceError}
            </p>
          )}
        </fieldset>
      </FormSection>

      <FormSection title="New document">
        <LetterFields
          errors={errors}
          letterTypes={letterTypes}
          parties={parties}
          values={state.values}
        />
        <LetterFilesField error={errors?.files} />
      </FormSection>

      <div className="flex items-center justify-end gap-3">
        <Link
          className="inline-flex h-10 items-center rounded-lg px-4 text-sm font-medium text-slate-600 hover:bg-slate-100"
          href={`/claims/${matterId}`}
        >
          Cancel
        </Link>
        <SubmitButton label="Add document" pending={pending} />
      </div>
    </form>
  );
}
