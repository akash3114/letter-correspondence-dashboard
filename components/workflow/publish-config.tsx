"use client";

import { useActionState } from "react";
import {
  publishWorkflowConfig,
  type ConfigFormState,
} from "@/app/(workspace)/admin/workflow/actions";
import { primaryButtonClasses } from "@/components/page-header";

export function PublishConfig() {
  const [state, action, pending] = useActionState<ConfigFormState, FormData>(
    (previous) => publishWorkflowConfig(previous, new FormData()),
    {},
  );
  return (
    <form action={action} className="space-y-3">
      <button className={primaryButtonClasses} disabled={pending} type="submit">
        {pending ? "Publishing..." : "Publish configuration version"}
      </button>
      {state.message && (
        <p className="text-sm text-teal-900" role="status">
          {state.message}
        </p>
      )}
    </form>
  );
}
