"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import {
  FormMessage,
  FormSection,
  LetterFields,
  LetterFilesField,
  SubmitButton,
} from "@/components/matters/letter-fields";
import type { Option } from "@/lib/matters";
import type { UploadPolicy } from "@/lib/uploads/policy";

export type EarlierLetter = {
  id: string;
  referenceNo: string;
  letterDate: string;
  subject: string;
  letterType: string;
};

export function AddLetterForm({
  earlierLetters,
  letterTypes,
  matterId,
  parties,
  uploadPolicy,
}: {
  earlierLetters: readonly EarlierLetter[];
  letterTypes: readonly Option[];
  matterId: string;
  parties: readonly Option[];
  uploadPolicy: UploadPolicy;
}) {
  const router = useRouter();
  const [state, setState] = useState<{
    message?: string;
    fieldErrors?: Record<string, string>;
  }>({});
  const [pending, setPending] = useState(false);
  const errors = state.fieldErrors;
  // The form remains mounted when validation fails, so checked boxes and text
  // fields keep their browser state without a server round-trip.
  const selectedReferences = new Set<string>();
  const referenceError = errors?.referencedCorrespondenceIds;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;

    setPending(true);
    setState({});
    try {
      const response = await fetch(`/api/uploads/claims/${matterId}/letters`, {
        method: "POST",
        headers: { Accept: "application/json" },
        body: new FormData(event.currentTarget),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        fieldErrors?: Record<string, string>;
        matterId?: string;
        warnings?: unknown[];
      };

      if (response.status === 401) {
        router.push("/login");
        return;
      }
      if (!response.ok) {
        setState({
          message:
            payload.error ??
            "The document could not be saved. Please try again.",
          fieldErrors: payload.fieldErrors,
        });
        return;
      }
      if (!payload.matterId) {
        setState({
          message:
            "The document was saved but its claim page could not be opened.",
        });
        return;
      }

      const notice =
        Array.isArray(payload.warnings) && payload.warnings.length > 0
          ? "?notice=future-date"
          : "";
      router.push(`/claims/${encodeURIComponent(payload.matterId)}${notice}`);
      router.refresh();
    } catch {
      setState({
        message:
          "The document could not be saved. Check your connection and try again.",
      });
    } finally {
      setPending(false);
    }
  }

  return (
    <form aria-busy={pending} className="space-y-6" onSubmit={handleSubmit}>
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
          values={undefined}
        />
        <LetterFilesField error={errors?.files} policy={uploadPolicy} />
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
