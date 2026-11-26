import type {
  InputHTMLAttributes,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from "react";
import { cn } from "@/lib/utils";

type FieldProps = {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  required?: boolean;
};

type TextFieldProps = FieldProps &
  Omit<
    InputHTMLAttributes<HTMLInputElement>,
    "id" | "aria-describedby" | "aria-invalid" | "required"
  >;

type TextAreaFieldProps = FieldProps &
  Omit<
    TextareaHTMLAttributes<HTMLTextAreaElement>,
    "id" | "aria-describedby" | "aria-invalid" | "required"
  >;

type SelectFieldProps = FieldProps &
  Omit<
    SelectHTMLAttributes<HTMLSelectElement>,
    "id" | "aria-describedby" | "aria-invalid" | "required"
  > & {
    options: readonly { label: string; value: string }[];
    placeholder?: string;
  };

const controlClasses =
  "min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm outline-none transition placeholder:text-slate-400 focus-visible:border-teal-700 focus-visible:ring-2 focus-visible:ring-teal-700/15 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-500 aria-invalid:border-rose-500 aria-invalid:focus-visible:ring-rose-500/15";

export function TextField({
  className,
  error,
  hint,
  id,
  label,
  required,
  ...inputProps
}: TextFieldProps) {
  const describedBy = getDescribedBy(id, hint, error);

  return (
    <div className="space-y-1.5">
      <FieldLabel id={id} label={label} required={required} />
      <input
        {...inputProps}
        aria-describedby={describedBy}
        aria-invalid={error ? true : undefined}
        className={cn(controlClasses, className)}
        id={id}
        required={required}
      />
      <FieldMessage error={error} hint={hint} id={id} />
    </div>
  );
}

export function TextAreaField({
  className,
  error,
  hint,
  id,
  label,
  required,
  ...textareaProps
}: TextAreaFieldProps) {
  const describedBy = getDescribedBy(id, hint, error);

  return (
    <div className="space-y-1.5">
      <FieldLabel id={id} label={label} required={required} />
      <textarea
        {...textareaProps}
        aria-describedby={describedBy}
        aria-invalid={error ? true : undefined}
        className={cn(controlClasses, "min-h-28 resize-y", className)}
        id={id}
        required={required}
      />
      <FieldMessage error={error} hint={hint} id={id} />
    </div>
  );
}

export function SelectField({
  className,
  error,
  hint,
  id,
  label,
  options,
  placeholder = "Select an option",
  required,
  ...selectProps
}: SelectFieldProps) {
  const describedBy = getDescribedBy(id, hint, error);

  return (
    <div className="space-y-1.5">
      <FieldLabel id={id} label={label} required={required} />
      <select
        {...selectProps}
        aria-describedby={describedBy}
        aria-invalid={error ? true : undefined}
        className={cn(controlClasses, className)}
        id={id}
        required={required}
      >
        <option value="">{placeholder}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <FieldMessage error={error} hint={hint} id={id} />
    </div>
  );
}

function FieldLabel({
  id,
  label,
  required,
}: {
  id: string;
  label: string;
  required?: boolean;
}) {
  return (
    <label className="block text-sm font-medium text-slate-800" htmlFor={id}>
      {label}
      {required && (
        <span aria-hidden="true" className="ml-1 text-rose-600">
          *
        </span>
      )}
      {required && <span className="sr-only"> (required)</span>}
    </label>
  );
}

function FieldMessage({
  error,
  hint,
  id,
}: {
  error?: string;
  hint?: string;
  id: string;
}) {
  return (
    <>
      {hint && !error && (
        <p className="text-xs leading-5 text-slate-500" id={`${id}-hint`}>
          {hint}
        </p>
      )}
      {error && (
        <p
          className="text-xs leading-5 text-rose-700"
          id={`${id}-error`}
          role="alert"
        >
          {error}
        </p>
      )}
    </>
  );
}

function getDescribedBy(
  id: string,
  hint?: string,
  error?: string,
): string | undefined {
  if (error) {
    return `${id}-error`;
  }

  return hint ? `${id}-hint` : undefined;
}
