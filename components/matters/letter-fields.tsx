import { FileUp } from "lucide-react";
import {
  SelectField,
  TextAreaField,
  TextField,
} from "@/components/form-fields";
import type { Option } from "@/lib/matters";
import type { UploadPolicy } from "@/lib/uploads/policy";

type FormValues = Record<string, string | string[]> | undefined;

function formatMegabytes(bytes: number) {
  const megabytes = bytes / (1024 * 1024);
  return `${Number.isInteger(megabytes) ? megabytes : megabytes.toFixed(2)} MB`;
}

export function textValue(values: FormValues, name: string) {
  const value = values?.[name];
  return typeof value === "string" ? value : undefined;
}

const directionOptions = [
  { value: "INCOMING", label: "Incoming (received)" },
  { value: "OUTGOING", label: "Outgoing (sent)" },
] as const;

export function LetterFields({
  errorPrefix = "",
  errors,
  fieldPrefix = "",
  letterTypes,
  parties,
  values,
}: {
  errorPrefix?: string;
  errors?: Record<string, string>;
  fieldPrefix?: string;
  letterTypes: readonly Option[];
  parties: readonly Option[];
  values: FormValues;
}) {
  const field = (name: string) => `${fieldPrefix}${name}`;
  const error = (name: string) => errors?.[`${errorPrefix}${name}`];
  const value = (name: string) => textValue(values, field(name));

  return (
    <div className="grid gap-5 sm:grid-cols-2">
      <SelectField
        defaultValue={value("direction")}
        error={error("direction")}
        id={field("direction")}
        label="Direction"
        name={field("direction")}
        options={directionOptions}
        required
      />
      <SelectField
        defaultValue={value("letterTypeId")}
        error={error("letterTypeId")}
        hint="Proposal, recommendation, observation, approval…"
        id={field("letterTypeId")}
        label="Document type"
        name={field("letterTypeId")}
        options={letterTypes}
        required
      />
      <TextField
        autoComplete="off"
        defaultValue={value("referenceNo")}
        error={error("referenceNo")}
        hint="Exactly as printed on the document."
        id={field("referenceNo")}
        label="Document reference no."
        maxLength={200}
        name={field("referenceNo")}
        required
      />
      <TextField
        defaultValue={value("statedAmountCrore")}
        error={error("statedAmountCrore")}
        hint="Optional. Amount mentioned in this document, in ₹ crore excl. GST."
        id={field("statedAmountCrore")}
        inputMode="decimal"
        label="Amount in document (₹ crore)"
        name={field("statedAmountCrore")}
        placeholder="e.g. 4.25"
      />
      <TextField
        defaultValue={value("letterDate")}
        error={error("letterDate")}
        id={field("letterDate")}
        label="Document date"
        name={field("letterDate")}
        required
        type="date"
      />
      <TextField
        defaultValue={value("receivedSentDate")}
        error={error("receivedSentDate")}
        id={field("receivedSentDate")}
        label="Received / sent date"
        name={field("receivedSentDate")}
        required
        type="date"
      />
      <SelectField
        defaultValue={value("fromPartyId")}
        error={error("fromPartyId")}
        id={field("fromPartyId")}
        label="From"
        name={field("fromPartyId")}
        options={parties}
        required
      />
      <SelectField
        defaultValue={value("toPartyId")}
        error={error("toPartyId")}
        id={field("toPartyId")}
        label="To"
        name={field("toPartyId")}
        options={parties}
        required
      />
      <div className="sm:col-span-2">
        <TextField
          defaultValue={value("letterSubject")}
          error={error("letterSubject")}
          id={field("letterSubject")}
          label="Document subject"
          maxLength={500}
          name={field("letterSubject")}
          required
        />
      </div>
      <div className="sm:col-span-2">
        <TextAreaField
          defaultValue={value("summary")}
          error={error("summary")}
          hint="What the document says or asks for."
          id={field("summary")}
          label="Summary"
          maxLength={5000}
          name={field("summary")}
          required
        />
      </div>
      <div className="sm:col-span-2">
        <TextAreaField
          className="min-h-20"
          defaultValue={value("letterRemarks")}
          error={error("letterRemarks")}
          id={field("letterRemarks")}
          label="Remarks"
          maxLength={4000}
          name={field("letterRemarks")}
        />
      </div>
    </div>
  );
}

export function LetterFilesField({
  error,
  name = "files",
  policy,
}: {
  error?: string;
  name?: string;
  policy: Pick<
    UploadPolicy,
    "allowedExtensions" | "maxFilesPerLetter" | "maxFileSizeBytes"
  >;
}) {
  const id = name.replaceAll(".", "-");
  const errorId = `${id}-error`;
  const hintId = `${id}-hint`;

  return (
    <div className="space-y-1.5">
      <label className="block text-sm font-medium text-slate-800" htmlFor={id}>
        Document files
        <span aria-hidden="true" className="ml-1 text-rose-600">
          *
        </span>
        <span className="sr-only"> (required)</span>
      </label>
      <div className="flex items-center gap-3 rounded-lg border border-dashed border-slate-300 bg-slate-50/70 px-4 py-4">
        <FileUp
          aria-hidden="true"
          className="shrink-0 text-teal-700"
          size={20}
        />
        <input
          accept={policy.allowedExtensions.join(",")}
          aria-describedby={error ? errorId : hintId}
          aria-invalid={error ? true : undefined}
          className="w-full text-sm text-slate-700 file:mr-3 file:rounded-md file:border-0 file:bg-teal-700 file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-white hover:file:bg-teal-800"
          id={id}
          multiple
          name={name}
          required
          type="file"
        />
      </div>
      {error ? (
        <p
          className="text-xs leading-5 text-rose-700"
          id={errorId}
          role="alert"
        >
          {error}
        </p>
      ) : (
        <p className="text-xs leading-5 text-slate-500" id={hintId}>
          Scanned document plus any annexures. Up to {policy.maxFilesPerLetter}{" "}
          files, {formatMegabytes(policy.maxFileSizeBytes)} each (
          {policy.allowedExtensions.join(" ")}
          ). Stored in the claim&apos;s document folder.
        </p>
      )}
    </div>
  );
}

export function FormSection({
  children,
  description,
  title,
}: {
  children: React.ReactNode;
  description?: string;
  title: string;
}) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="border-b border-slate-100 px-6 py-4 sm:px-8">
        <h2 className="text-base font-semibold text-slate-900">{title}</h2>
        {description && (
          <p className="mt-1 text-sm text-slate-500">{description}</p>
        )}
      </div>
      <div className="space-y-5 px-6 py-6 sm:px-8">{children}</div>
    </section>
  );
}

export function FormMessage({
  message,
  formError,
}: {
  message?: string;
  formError?: string;
}) {
  if (!message && !formError) {
    return null;
  }

  return (
    <div
      className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
      role="alert"
    >
      {formError ?? message}
    </div>
  );
}

export function SubmitButton({
  label,
  pending,
}: {
  label: string;
  pending: boolean;
}) {
  return (
    <button
      className="inline-flex h-10 items-center rounded-lg bg-teal-700 px-5 text-sm font-semibold text-white shadow-sm transition hover:bg-teal-800 disabled:cursor-wait disabled:opacity-70"
      disabled={pending}
      type="submit"
    >
      {pending ? "Saving…" : label}
    </button>
  );
}
