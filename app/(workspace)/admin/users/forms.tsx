"use client";

import {
  startTransition,
  useActionState,
  useEffect,
  useRef,
  useState,
} from "react";
import { ACTIONS } from "@/lib/authz";
import type { FormState } from "./actions";

type FormAction = (state: FormState, formData: FormData) => Promise<FormState>;

const initialState: FormState = {};

const selectClassName = "bg-background rounded-md border px-3 py-2";

// Submitting through a transition avoids React's automatic form reset, so a
// rejected submission keeps the administrator's input; reset only on success.
function useFormSubmission(action: FormAction) {
  const formRef = useRef<HTMLFormElement>(null);
  const [state, formAction, pending] = useActionState(action, initialState);
  useEffect(() => {
    if (state.ok) formRef.current?.reset();
  }, [state]);
  const submit = (form: HTMLFormElement) => {
    const data = new FormData(form);
    startTransition(() => formAction(data));
  };
  return { formRef, state, pending, submit };
}

function FormError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <p
      aria-live="polite"
      className="text-destructive basis-full text-sm md:col-span-full"
      role="alert"
    >
      {message}
    </p>
  );
}

function SubmitButton({
  ariaLabel,
  children,
  pending,
  variant = "primary",
}: {
  ariaLabel?: string;
  children: React.ReactNode;
  pending: boolean;
  variant?: "primary" | "link";
}) {
  return (
    <button
      aria-label={ariaLabel}
      className={
        variant === "link"
          ? "text-destructive text-sm underline disabled:opacity-60"
          : "bg-primary text-primary-foreground rounded-md px-3 py-2 text-sm font-medium disabled:opacity-60"
      }
      disabled={pending}
      type="submit"
    >
      {children}
    </button>
  );
}

export function ActionForm({
  action,
  children,
  className,
  submitAriaLabel,
  submitLabel,
  submitVariant,
  submitWrapperClassName,
}: {
  action: FormAction;
  children?: React.ReactNode;
  className?: string;
  submitAriaLabel?: string;
  submitLabel: string;
  submitVariant?: "primary" | "link";
  submitWrapperClassName?: string;
}) {
  const { formRef, state, pending, submit } = useFormSubmission(action);
  const button = (
    <SubmitButton
      ariaLabel={submitAriaLabel}
      pending={pending}
      variant={submitVariant}
    >
      {submitLabel}
    </SubmitButton>
  );

  return (
    <form
      className={className}
      onSubmit={(event) => {
        event.preventDefault();
        submit(event.currentTarget);
      }}
      ref={formRef}
    >
      {children}
      {submitWrapperClassName ? (
        <div className={submitWrapperClassName}>{button}</div>
      ) : (
        button
      )}
      <FormError message={state.error} />
    </form>
  );
}

type Option = { id: string; code: string; name: string };

export function ProjectAssignmentPicker({
  idPrefix,
  projects,
}: {
  idPrefix: string;
  projects: Option[];
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  // A successful submission resets the surrounding form; keep the visible
  // search and selected count in sync with the native checkboxes.
  useEffect(() => {
    const form = containerRef.current?.closest("form");
    if (!form) return;
    const handleReset = () => {
      setQuery("");
      setSelectedIds([]);
    };
    form.addEventListener("reset", handleReset);
    return () => form.removeEventListener("reset", handleReset);
  }, []);

  const normalizedQuery = query.trim().toLowerCase();
  const matchesQuery = (project: Option) =>
    `${project.code} ${project.name}`.toLowerCase().includes(normalizedQuery);
  const visibleProjects = normalizedQuery
    ? projects.filter(matchesQuery)
    : projects;
  const selectedProjects = projects.filter((project) =>
    selectedIds.includes(project.id),
  );
  const searchId = `${idPrefix}-project-search`;

  return (
    <div className="space-y-2" ref={containerRef}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <label
          className="grid w-full max-w-xs gap-1 text-sm"
          htmlFor={searchId}
        >
          <span className="font-medium text-slate-800">Find a project</span>
          <input
            className="bg-background rounded-md border border-slate-300 px-3 py-2 text-slate-950"
            id={searchId}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.preventDefault();
            }}
            placeholder="Project code or name"
            type="search"
            value={query}
          />
        </label>
        <p
          aria-live="polite"
          className="text-xs font-medium whitespace-nowrap text-slate-600"
        >
          {selectedIds.length} of {projects.length} projects selected
        </p>
        <p className="sr-only" id={`${idPrefix}-project-summary`}>
          {selectedProjects.length === 0
            ? "No projects selected."
            : `Selected projects: ${selectedProjects
                .map((project) => project.code)
                .join(", ")}.`}
        </p>
      </div>
      {visibleProjects.length === 0 ? (
        <p className="rounded-md border border-dashed border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-600">
          No active projects match &ldquo;{query.trim()}&rdquo;.
        </p>
      ) : null}
      <div
        aria-describedby={`${idPrefix}-project-summary`}
        className="grid max-h-56 gap-2 overflow-y-auto rounded-md border border-slate-300 bg-white p-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
      >
        {projects.map((project) => (
          <label
            className={
              matchesQuery(project)
                ? "flex items-start gap-2 text-sm text-slate-800"
                : "hidden"
            }
            key={project.id}
          >
            <input
              className="mt-0.5"
              name="projectIds"
              onChange={(event) =>
                setSelectedIds((current) =>
                  event.target.checked
                    ? [...current, project.id]
                    : current.filter((id) => id !== project.id),
                )
              }
              type="checkbox"
              value={project.id}
            />
            <span>
              <span className="font-medium">{project.code}</span> —{" "}
              {project.name}
            </span>
          </label>
        ))}
      </div>
    </div>
  );
}

export function ScopeGrantForm({
  action,
  userId,
  entities,
  projects,
  claimTypes,
}: {
  action: FormAction;
  userId: string;
  entities: Option[];
  projects: (Option & { entityId: string })[];
  claimTypes: Option[];
}) {
  const { formRef, state, pending, submit } = useFormSubmission(action);
  const [entityId, setEntityId] = useState("");
  const [projectId, setProjectId] = useState("");
  const [clientError, setClientError] = useState<string>();
  const [handledState, setHandledState] = useState(state);
  if (state !== handledState) {
    setHandledState(state);
    if (state.ok) {
      setEntityId("");
      setProjectId("");
    }
  }
  const visibleProjects = entityId
    ? projects.filter((project) => project.entityId === entityId)
    : projects;

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        if (new FormData(form).getAll("actions").length === 0) {
          setClientError("Choose at least one action.");
          return;
        }
        setClientError(undefined);
        submit(form);
      }}
      ref={formRef}
    >
      <input name="userId" type="hidden" value={userId} />
      <p className="text-muted-foreground text-sm">
        Personal scope grants apply only to this user. An allow assigns this
        scope to all of the user&apos;s effective role permissions; the selected
        actions add permissions. A matching deny overrides allows for the
        selected actions.
      </p>
      <div className="grid gap-3 md:grid-cols-4">
        <label className="grid gap-1.5 text-sm">
          <span className="font-medium">Effect</span>
          <select className={selectClassName} name="effect">
            <option value="ALLOW">Allow</option>
            <option value="DENY">Deny</option>
          </select>
        </label>
        <label className="grid gap-1.5 text-sm">
          <span className="font-medium">Entity (optional)</span>
          <select
            className={selectClassName}
            name="entityId"
            value={entityId}
            onChange={(event) => {
              const next = event.target.value;
              setEntityId(next);
              if (
                next &&
                projects.find((project) => project.id === projectId)
                  ?.entityId !== next
              ) {
                setProjectId("");
              }
            }}
          >
            <option value="">All entities</option>
            {entities.map((entity) => (
              <option key={entity.id} value={entity.id}>
                {entity.code} — {entity.name}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1.5 text-sm">
          <span className="font-medium">Project (optional)</span>
          <select
            className={selectClassName}
            name="projectId"
            value={projectId}
            onChange={(event) => setProjectId(event.target.value)}
          >
            <option value="">All projects</option>
            {visibleProjects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.code} — {project.name}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1.5 text-sm">
          <span className="font-medium">Claim type (optional)</span>
          <select
            className={selectClassName}
            name="claimTypeId"
            defaultValue=""
          >
            <option value="">All claim types</option>
            {claimTypes.map((claimType) => (
              <option key={claimType.id} value={claimType.id}>
                {claimType.code} — {claimType.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-medium">Actions</legend>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {ACTIONS.map((action) => (
            <label className="flex items-center gap-2 text-sm" key={action}>
              <input
                name="actions"
                type="checkbox"
                value={action}
                onChange={() => setClientError(undefined)}
              />
              {action}
            </label>
          ))}
        </div>
      </fieldset>
      <SubmitButton pending={pending}>Add scope grant</SubmitButton>
      <FormError message={clientError ?? state.error} />
    </form>
  );
}
