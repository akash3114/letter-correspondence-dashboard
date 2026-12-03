"use client";

import { useState } from "react";
import type { Action } from "@/generated/prisma/client";
import { ACTIONS, can, type AuthorizationUser } from "@/lib/authz";

type Project = {
  id: string;
  entityId: string;
  code: string;
  name: string;
  isActive: boolean;
};
type ClaimType = { id: string; code: string; name: string; isActive: boolean };

export function AccessPreview({
  user,
  active,
  projects,
  claimTypes,
}: {
  user: AuthorizationUser;
  active: boolean;
  projects: Project[];
  claimTypes: ClaimType[];
}) {
  const [projectId, setProjectId] = useState(projects[0]?.id ?? "");
  const [claimTypeId, setClaimTypeId] = useState(claimTypes[0]?.id ?? "");
  const [action, setAction] = useState<Action>("view");
  const project = projects.find((item) => item.id === projectId);
  const claimType = claimTypes.find((item) => item.id === claimTypeId);
  const allowed =
    project && claimType
      ? can(user, action, {
          entityId: project.entityId,
          projectId: project.id,
          claimTypeId: claimType.id,
        })
      : null;

  return (
    <details className="bg-muted/40 rounded-md p-4">
      <summary className="cursor-pointer text-sm font-medium">
        Preview effective access
      </summary>
      <div className="mt-4 space-y-3">
        <p className="text-muted-foreground text-sm">
          Role permissions define actions, but matter access also requires an
          allow scope grant covering this scope. Matching denies override both.
          An active custom role adds its permissions and scopes; an inactive
          custom role or department is ignored at sign-in and when matching
          workflow targets. Department is used for approval targeting, not
          matter access. This preview checks one project, claim type, and
          action.
        </p>
        {!active && (
          <p className="text-sm font-medium">
            This account is inactive and cannot sign in.
          </p>
        )}
        {projects.length === 0 || claimTypes.length === 0 ? (
          <p className="text-sm">
            Add a project and claim type to check access.
          </p>
        ) : (
          <>
            <div className="grid gap-3 md:grid-cols-3">
              <label className="grid gap-1.5 text-sm">
                Project
                <select
                  className="bg-background rounded-md border px-3 py-2"
                  value={projectId}
                  onChange={(event) => setProjectId(event.target.value)}
                >
                  {projects.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.code} — {item.name}
                      {item.isActive ? "" : " (inactive)"}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid gap-1.5 text-sm">
                Claim type
                <select
                  className="bg-background rounded-md border px-3 py-2"
                  value={claimTypeId}
                  onChange={(event) => setClaimTypeId(event.target.value)}
                >
                  {claimTypes.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.code} — {item.name}
                      {item.isActive ? "" : " (inactive)"}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid gap-1.5 text-sm">
                Action
                <select
                  className="bg-background rounded-md border px-3 py-2"
                  value={action}
                  onChange={(event) => setAction(event.target.value as Action)}
                >
                  {ACTIONS.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p className="text-sm font-medium" aria-live="polite">
              {!active
                ? "Access unavailable: account inactive."
                : allowed
                  ? "Allowed for this scope."
                  : "Denied for this scope."}
            </p>
          </>
        )}
      </div>
    </details>
  );
}
