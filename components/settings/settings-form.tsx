"use client";

import { useActionState } from "react";
import {
  saveSetting,
  type SettingFormState,
} from "@/app/(workspace)/admin/settings/actions";
import { TextAreaField } from "@/components/form-fields";
import { primaryButtonClasses } from "@/components/page-header";

export function SettingForm({
  settingKey,
  description,
  value,
}: {
  settingKey: string;
  description: string;
  value: string;
}) {
  const [state, action, pending] = useActionState<SettingFormState, FormData>(
    (previous, formData) => saveSetting(previous, formData),
    {},
  );
  return (
    <form
      action={action}
      className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
    >
      <input name="key" type="hidden" value={settingKey} />
      <div>
        <h3 className="font-medium text-slate-900">{settingKey}</h3>
        <p className="mt-1 text-sm text-slate-600">{description}</p>
      </div>
      <TextAreaField
        className="min-h-20 font-mono"
        defaultValue={state.values?.value ?? value}
        error={state.errors?.value}
        id={`value-${settingKey}`}
        label="JSON value"
        name="value"
        required
      />
      {state.message && (
        <p aria-live="polite" className="text-sm text-teal-900" role="status">
          {state.message}
        </p>
      )}
      <button className={primaryButtonClasses} disabled={pending} type="submit">
        {pending ? "Saving..." : "Save setting"}
      </button>
    </form>
  );
}
