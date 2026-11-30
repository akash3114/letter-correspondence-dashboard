"use client";

import Link from "next/link";
import { useActionState } from "react";
import { SelectField, TextField } from "@/components/form-fields";
import {
  primaryButtonClasses,
  secondaryButtonClasses,
} from "@/components/page-header";
import {
  deleteApprovalTarget,
  deleteWorkflowCondition,
  saveAgeingBucket,
  saveApprovalTarget,
  saveStatus,
  saveTransition,
  saveWorkflowCondition,
  type ConfigFormState,
} from "@/app/(workspace)/admin/workflow/actions";
import { ACTIONS } from "@/lib/authz";

export type ConfigKind =
  | "statuses"
  | "transitions"
  | "ageing-buckets"
  | "approval-targets"
  | "conditions";

export type ConfigOption = { value: string; label: string };

const ACTION_VALUES = ACTIONS.map((action) => ({
  value: action,
  label: action,
}));

const approvalModes = [
  { value: "ONE", label: "ONE — a single configured target" },
  { value: "ANY", label: "ANY — one approval from any target" },
  { value: "ALL", label: "ALL — every distinct target approves" },
];

const targetKinds = [
  { value: "SYSTEM_ROLE", label: "System role" },
  { value: "CUSTOM_ROLE", label: "Custom role" },
  { value: "DEPARTMENT", label: "Department" },
  { value: "USER", label: "Named user" },
];

export function ConfigEditor({
  kind,
  record,
  options,
}: {
  kind: ConfigKind;
  record?: Record<string, string>;
  options: {
    statuses: ConfigOption[];
    roles: ConfigOption[];
    projects: ConfigOption[];
    documentTypes: ConfigOption[];
    departments: ConfigOption[];
    customRoles: ConfigOption[];
    users: ConfigOption[];
    transitions: ConfigOption[];
  };
}) {
  const [state, action, pending] = useActionState<ConfigFormState, FormData>(
    (previous, formData) => {
      if (kind === "statuses") return saveStatus(previous, formData);
      if (kind === "transitions") return saveTransition(previous, formData);
      if (kind === "ageing-buckets")
        return saveAgeingBucket(previous, formData);
      if (kind === "approval-targets")
        return saveApprovalTarget(previous, formData);
      return saveWorkflowCondition(previous, formData);
    },
    {},
  );
  const value = (key: string) => record?.[key] ?? "";
  const checked = (key: string) => record?.[key] === "true";
  const checkbox = (key: string, label: string, hint?: string) => (
    <label className="flex items-start gap-3 text-sm text-slate-800" key={key}>
      <input
        className="mt-1 size-4 accent-teal-700"
        defaultChecked={checked(key)}
        name={key}
        type="checkbox"
      />
      <span>
        <span className="block font-medium">{label}</span>
        {hint && <span className="text-slate-600">{hint}</span>}
      </span>
    </label>
  );

  return (
    <form
      action={action}
      className="space-y-5 rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6"
    >
      <div>
        <h2 className="text-lg font-semibold text-slate-950">
          {record ? "Edit" : "Add"} {kind.replace("-", " ")}
        </h2>
        <p className="mt-1 text-sm text-slate-600">
          Fields marked with an asterisk are required. Changes are audited.
        </p>
      </div>
      {state.message && (
        <p
          className="rounded-lg border border-teal-200 bg-teal-50 p-3 text-sm text-teal-900"
          role="status"
        >
          {state.message}
        </p>
      )}
      {record?.id && <input name="id" type="hidden" value={record.id} />}

      <div className="grid gap-4 sm:grid-cols-2">
        {kind === "statuses" && (
          <>
            <TextField
              defaultValue={value("name")}
              error={state.errors?.name}
              id="name"
              label="Name"
              name="name"
              required
            />
            <SelectField
              defaultValue={value("category") || "OPEN"}
              error={state.errors?.category}
              id="category"
              label="Category"
              name="category"
              options={[
                { value: "OPEN", label: "OPEN" },
                { value: "CLOSED", label: "CLOSED" },
              ]}
              required
            />
            <TextField
              defaultValue={value("sortOrder") || "0"}
              error={state.errors?.sortOrder}
              id="sortOrder"
              inputMode="numeric"
              label="Sort order"
              name="sortOrder"
              required
            />
            {checkbox(
              "isInitial",
              "Initial status",
              "Used when a new matter is created.",
            )}
            {checkbox(
              "isActive",
              "Active",
              "Inactive values remain in history.",
            )}
          </>
        )}

        {kind === "transitions" && (
          <>
            <SelectField
              defaultValue={value("fromStatusId")}
              error={state.errors?.fromStatusId}
              id="fromStatusId"
              label="From status"
              name="fromStatusId"
              options={options.statuses}
              required
            />
            <SelectField
              defaultValue={value("toStatusId")}
              error={state.errors?.toStatusId}
              id="toStatusId"
              label="To status"
              name="toStatusId"
              options={options.statuses}
              required
            />
            <SelectField
              defaultValue={value("actionKey") || "edit"}
              error={state.errors?.actionKey}
              id="actionKey"
              label="Action"
              name="actionKey"
              options={ACTION_VALUES}
              required
            />
            <TextField
              defaultValue={value("label")}
              error={state.errors?.label}
              id="label"
              label="Button label"
              name="label"
              required
            />
            <SelectField
              defaultValue={value("approvalMode") || "ONE"}
              error={state.errors?.approvalMode}
              id="approvalMode"
              label="Approval pattern"
              name="approvalMode"
              options={approvalModes}
              required
            />
            <div className="sm:col-span-2">
              <label
                className="block text-sm font-medium text-slate-800"
                htmlFor="roleIds"
              >
                Allowed system roles
              </label>
              <select
                className="mt-1 min-h-24 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                defaultValue={(record?.roleIds ?? "")
                  .split(",")
                  .filter(Boolean)}
                id="roleIds"
                multiple
                name="roleIds"
                required
              >
                {options.roles.map((role) => (
                  <option key={role.value} value={role.value}>
                    {role.label}
                  </option>
                ))}
              </select>
            </div>
            {checkbox("requiresRemarks", "Remarks required")}
            {checkbox("requiresClosureDocument", "Closure document required")}
            {checkbox(
              "requiresSupportingDocument",
              "Supporting document required",
              "A clean document on the same matter is required for completion submission.",
            )}
            {checkbox("isActive", "Active")}
          </>
        )}

        {kind === "ageing-buckets" && (
          <>
            <TextField
              defaultValue={value("label")}
              error={state.errors?.label}
              id="label"
              label="Label"
              name="label"
              required
            />
            <TextField
              defaultValue={value("minDays") || "0"}
              error={state.errors?.minDays}
              id="minDays"
              inputMode="numeric"
              label="Minimum days"
              name="minDays"
              required
            />
            <TextField
              defaultValue={value("maxDays")}
              error={state.errors?.maxDays}
              hint="Leave empty for no upper bound."
              id="maxDays"
              inputMode="numeric"
              label="Maximum days"
              name="maxDays"
            />
            <TextField
              defaultValue={value("sortOrder") || "0"}
              error={state.errors?.sortOrder}
              id="sortOrder"
              inputMode="numeric"
              label="Sort order"
              name="sortOrder"
              required
            />
          </>
        )}

        {kind === "approval-targets" && (
          <>
            <SelectField
              defaultValue={value("transitionId")}
              error={state.errors?.transitionId}
              id="transitionId"
              label="Transition"
              name="transitionId"
              options={options.transitions}
              required
            />
            <SelectField
              defaultValue={value("kind") || "SYSTEM_ROLE"}
              error={state.errors?.kind}
              id="kind"
              label="Target kind"
              name="kind"
              options={targetKinds}
              required
            />
            <SelectField
              defaultValue={value("systemRoleId")}
              error={state.errors?.systemRoleId}
              id="systemRoleId"
              label="System role"
              name="systemRoleId"
              options={options.roles}
            />
            <SelectField
              defaultValue={value("customRoleId")}
              error={state.errors?.customRoleId}
              id="customRoleId"
              label="Custom role"
              name="customRoleId"
              options={options.customRoles}
            />
            <SelectField
              defaultValue={value("departmentId")}
              error={state.errors?.departmentId}
              id="departmentId"
              label="Department"
              name="departmentId"
              options={options.departments}
            />
            <SelectField
              defaultValue={value("userId")}
              error={state.errors?.userId}
              id="userId"
              label="Named user"
              name="userId"
              options={options.users}
            />
            {checkbox("isActive", "Active", "Inactive targets are ignored.")}
          </>
        )}

        {kind === "conditions" && (
          <>
            <SelectField
              defaultValue={value("transitionId")}
              error={state.errors?.transitionId}
              id="transitionId"
              label="Transition"
              name="transitionId"
              options={options.transitions}
              required
            />
            <SelectField
              defaultValue={value("projectId")}
              error={state.errors?.projectId}
              id="projectId"
              label="Project"
              name="projectId"
              options={options.projects}
            />
            <SelectField
              defaultValue={value("documentTypeId")}
              error={state.errors?.documentTypeId}
              id="documentTypeId"
              label="Document type (clean document on matter)"
              name="documentTypeId"
              options={options.documentTypes}
            />
            {checkbox("isActive", "Active")}
          </>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          className={primaryButtonClasses}
          disabled={pending}
          type="submit"
        >
          {pending ? "Saving..." : "Save changes"}
        </button>
        <Link
          className={secondaryButtonClasses}
          href={`/admin/workflow/${kind}`}
        >
          Cancel
        </Link>
        {record?.id && kind === "approval-targets" && (
          <button
            className={secondaryButtonClasses}
            disabled={pending}
            onClick={() => {
              const formData = new FormData();
              formData.set("id", record?.id ?? "");
              void deleteApprovalTarget({}, formData);
            }}
            type="button"
          >
            Remove target
          </button>
        )}
        {record?.id && kind === "conditions" && (
          <button
            className={secondaryButtonClasses}
            disabled={pending}
            onClick={() => {
              const formData = new FormData();
              formData.set("id", record?.id ?? "");
              void deleteWorkflowCondition({}, formData);
            }}
            type="button"
          >
            Remove condition
          </button>
        )}
      </div>
    </form>
  );
}
