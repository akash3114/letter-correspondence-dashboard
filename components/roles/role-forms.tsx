"use client";

import { useActionState } from "react";
import { TextField } from "@/components/form-fields";
import { primaryButtonClasses } from "@/components/page-header";
import {
  saveCustomRole,
  saveDepartment,
  type RoleFormState,
} from "@/app/(workspace)/admin/users/role-actions";
import { ACTIONS } from "@/lib/authz";

export function DepartmentForm({
  record,
}: {
  record?: {
    id: string;
    name: string;
    code?: string | null;
    isActive: boolean;
  };
}) {
  const [state, action, pending] = useActionState<RoleFormState, FormData>(
    (previous, formData) => saveDepartment(previous, formData),
    {},
  );
  const idSuffix = record?.id ?? "new";
  return (
    <form
      action={action}
      className="space-y-3 rounded-xl border border-slate-200 bg-white p-4"
    >
      <h3 className="font-medium text-slate-900">
        {record ? "Edit department" : "New department"}
      </h3>
      {record && <input name="id" type="hidden" value={record.id} />}
      <TextField
        defaultValue={record?.name}
        error={state.errors?.name}
        id={`dept-name-${idSuffix}`}
        label="Name"
        name="name"
        required
      />
      <TextField
        defaultValue={record?.code ?? ""}
        error={state.errors?.code}
        id={`dept-code-${idSuffix}`}
        label="Code"
        name="code"
      />
      <label className="flex items-center gap-3 text-sm text-slate-800">
        <input
          className="size-4 accent-teal-700"
          defaultChecked={record?.isActive ?? true}
          name="isActive"
          type="checkbox"
        />
        Active
      </label>
      {state.message && (
        <p className="text-sm text-teal-900" role="status">
          {state.message}
        </p>
      )}
      <button
        aria-label={record ? "Save department changes" : "Create department"}
        className={primaryButtonClasses}
        disabled={pending}
        type="submit"
      >
        Save department
      </button>
    </form>
  );
}

export function CustomRoleForm({
  record,
  actionKeys = [],
  scopeGrants = [],
}: {
  record?: { id: string; key: string; name: string; isActive: boolean };
  actionKeys?: string[];
  scopeGrants?: {
    effect: "ALLOW" | "DENY";
    entityId: string | null;
    projectId: string | null;
    claimTypeId: string | null;
    actions: string[];
  }[];
}) {
  const [state, action, pending] = useActionState<RoleFormState, FormData>(
    (previous, formData) => saveCustomRole(previous, formData),
    {},
  );
  const idSuffix = record?.id ?? "new";
  return (
    <form
      action={action}
      className="space-y-3 rounded-xl border border-slate-200 bg-white p-4"
    >
      <h3 className="font-medium text-slate-900">
        {record ? "Edit custom role" : "New custom role"}
      </h3>
      {record && <input name="id" type="hidden" value={record.id} />}
      <TextField
        defaultValue={record?.key}
        error={state.errors?.key}
        id={`role-key-${idSuffix}`}
        label="Key"
        name="key"
        required
      />
      <TextField
        defaultValue={record?.name}
        error={state.errors?.name}
        id={`role-name-${idSuffix}`}
        label="Name"
        name="name"
        required
      />
      <fieldset>
        <legend className="text-sm font-medium text-slate-800">
          Permissions
        </legend>
        <div className="mt-2 grid gap-2 sm:grid-cols-3">
          {ACTIONS.filter((actionKey) => actionKey !== "configure").map(
            (actionKey) => (
              <label
                className="flex items-center gap-2 text-sm text-slate-700"
                key={actionKey}
              >
                <input
                  className="size-4 accent-teal-700"
                  defaultChecked={actionKeys.includes(actionKey)}
                  name="actionKeys"
                  type="checkbox"
                  value={actionKey}
                />
                {actionKey}
              </label>
            ),
          )}
        </div>
      </fieldset>
      <label
        className="block text-sm font-medium text-slate-800"
        htmlFor={`role-scopes-${record?.id ?? "new"}`}
      >
        Scope grants (JSON)
        <textarea
          className="mt-1 min-h-28 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs"
          defaultValue={JSON.stringify(scopeGrants, undefined, 2)}
          id={`role-scopes-${record?.id ?? "new"}`}
          name="scopeGrants"
        />
        <span className="mt-1 block font-normal text-slate-500">
          Array of grants with effect, optional entity/project/claim type UUIDs,
          and actions. Empty values apply globally.
        </span>
        {state.errors?.scopeGrants && (
          <span className="mt-1 block text-rose-700">
            {state.errors.scopeGrants}
          </span>
        )}
      </label>
      <label className="flex items-center gap-3 text-sm text-slate-800">
        <input
          className="size-4 accent-teal-700"
          defaultChecked={record?.isActive ?? true}
          name="isActive"
          type="checkbox"
        />
        Active
      </label>
      {state.message && (
        <p className="text-sm text-teal-900" role="status">
          {state.message}
        </p>
      )}
      <button
        aria-label={
          record ? `Save custom role ${record.name}` : "Create custom role"
        }
        className={primaryButtonClasses}
        disabled={pending}
        type="submit"
      >
        Save custom role
      </button>
    </form>
  );
}
