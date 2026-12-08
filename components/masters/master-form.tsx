"use client";

import Link from "next/link";
import { useActionState } from "react";
import { saveMaster } from "@/app/(workspace)/admin/masters/actions";
import { SelectField, TextField } from "@/components/form-fields";
import {
  primaryButtonClasses,
  secondaryButtonClasses,
} from "@/components/page-header";
import { masters, type MasterKind, type MasterRow } from "@/lib/master-data";

export function MasterForm({
  kind,
  record,
  entities,
}: {
  kind: MasterKind;
  record?: MasterRow;
  entities: { value: string; label: string }[];
}) {
  const [state, action, pending] = useActionState(saveMaster, {});
  const config = masters[kind];
  const value = (
    name:
      | "name"
      | "code"
      | "entityId"
      | "partyKind"
      | "section"
      | "state"
      | "chainage"
      | "lengthKm"
      | "nhNumber"
      | "tollPlaza",
  ) => (state.values ? (state.values[name] ?? "") : record?.[name]);
  return (
    <form
      action={action}
      className="space-y-5 rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6"
    >
      <div>
        <h2 className="text-lg font-semibold text-slate-950">
          {record ? `Edit ${config.singular}` : `New ${config.singular}`}
        </h2>
        <p className="mt-1 text-sm text-slate-600">
          Fields marked with an asterisk are required.
        </p>
      </div>
      {state.message && (
        <p
          role="alert"
          className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800"
        >
          {state.message}
        </p>
      )}
      <input type="hidden" name="kind" value={kind} />
      {record && <input type="hidden" name="id" value={record.id} />}
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          id="name"
          name="name"
          label="Name"
          defaultValue={value("name")}
          error={state.errors?.name}
          maxLength={200}
          required
        />
        {config.code && (
          <TextField
            id="code"
            name="code"
            label="Code"
            defaultValue={value("code")}
            error={state.errors?.code}
            maxLength={50}
            required
          />
        )}
        {kind === "projects" && (
          <>
            <SelectField
              id="entityId"
              name="entityId"
              label="Entity"
              options={entities}
              defaultValue={value("entityId")}
              error={state.errors?.entityId}
              hint="Only active entities can be selected."
              required
            />
            <TextField
              id="section"
              name="section"
              label="Section"
              defaultValue={value("section")}
              error={state.errors?.section}
              maxLength={200}
            />
            <TextField
              id="state"
              name="state"
              label="State"
              defaultValue={value("state")}
              error={state.errors?.state}
              maxLength={200}
            />
            <TextField
              id="chainage"
              name="chainage"
              label="Chainage"
              defaultValue={value("chainage")}
              error={state.errors?.chainage}
              maxLength={200}
            />
            <TextField
              id="lengthKm"
              name="lengthKm"
              label="Length (km)"
              defaultValue={value("lengthKm")}
              error={state.errors?.lengthKm}
              inputMode="decimal"
            />
            <TextField
              id="nhNumber"
              name="nhNumber"
              label="NH number"
              defaultValue={value("nhNumber")}
              error={state.errors?.nhNumber}
              maxLength={200}
            />
            <TextField
              id="tollPlaza"
              name="tollPlaza"
              label="Toll plaza"
              defaultValue={value("tollPlaza")}
              error={state.errors?.tollPlaza}
              maxLength={200}
            />
          </>
        )}
        {kind === "parties" && (
          <SelectField
            id="partyKind"
            name="partyKind"
            label="Party kind"
            defaultValue={value("partyKind")}
            error={state.errors?.partyKind}
            required
            options={[
              { value: "SPV", label: "SPV" },
              { value: "NHAI", label: "NHAI" },
              { value: "CONTRACTOR", label: "Contractor" },
              { value: "OTHER", label: "Other" },
            ]}
          />
        )}
      </div>
      <div className="space-y-3 border-t border-slate-100 pt-4">
        <label className="flex items-start gap-3 text-sm text-slate-800">
          <input
            className="mt-1 size-4 accent-teal-700"
            type="checkbox"
            name="isActive"
            defaultChecked={
              state.values
                ? state.values.isActive === "on"
                : (record?.isActive ?? true)
            }
          />
          <span>
            <span className="block font-medium">Active</span>
            <span className="text-slate-600">
              Inactive values remain in existing records but are unavailable for
              new selections.
            </span>
          </span>
        </label>
        {kind === "document-types" && (
          <label className="flex items-center gap-3 text-sm font-medium text-slate-800">
            <input
              className="size-4 accent-teal-700"
              type="checkbox"
              name="isClosureDocument"
              defaultChecked={
                state.values
                  ? state.values.isClosureDocument === "on"
                  : (record?.isClosureDocument ?? false)
              }
            />
            Closure document
          </label>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <button
          className={`${primaryButtonClasses} disabled:opacity-60`}
          disabled={pending}
          type="submit"
        >
          {pending ? "Saving..." : "Save changes"}
        </button>
        <Link
          className={secondaryButtonClasses}
          href={`/admin/masters/${kind}`}
        >
          Cancel
        </Link>
      </div>
    </form>
  );
}
