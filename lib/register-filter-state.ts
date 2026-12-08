import type { MatterFilterState } from "@/lib/matter-filters";

/** Free-text controls only; selects and ids keep their exact submitted value. */
const TRIMMED_FORM_FIELDS = new Set(["q", "number"]);

/**
 * Serializes the live filter form for in-place filtering. Blank filter values
 * are dropped and `page` is never carried over, so every apply starts at page 1.
 * Repeated keys keep their submission order.
 */
export function registerFilterParams(formData: FormData): URLSearchParams {
  const params = new URLSearchParams();
  for (const [key, rawValue] of formData) {
    if (typeof rawValue !== "string" || key === "page") continue;
    const value = TRIMMED_FORM_FIELDS.has(key) ? rawValue.trim() : rawValue;
    // Column visibility is not a filter: an empty selection is meaningful and
    // must stay in the URL so the server does not fall back to the defaults.
    if (!value && key !== "cols") continue;
    params.append(key, value);
  }
  params.delete("page");
  return params;
}

/** Client-side apply target: the register path plus the live form query. */
export function registerFilterHref(
  basePath: string,
  formData: FormData,
  columns: readonly string[],
): string {
  const params = registerFilterParams(formData);
  params.set("cols", columns.join(","));
  const query = params.toString();
  return query ? `${basePath}?${query}` : basePath;
}

/**
 * The register controls are still a single-select UI. They read and write the
 * first canonical value; the parser keeps any additional URL values.
 */
export type RegisterControlValues = {
  project: string;
  type: string;
  status: string;
  from: string;
  to: string;
};

export type RegisterControlField = keyof RegisterControlValues;

export function registerControlValues(
  filters: MatterFilterState,
): RegisterControlValues {
  return {
    project: filters.projectIds[0] ?? "",
    type: filters.claimTypeIds[0] ?? "",
    status: filters.statusIds[0] ?? "",
    from: filters.letterFrom[0] ?? "",
    to: filters.letterTo[0] ?? "",
  };
}

/**
 * Project is the parent filter, so changing it clears the dependent party
 * values. The server re-renders the options for the new project when the form
 * is submitted; until then a stale party id must never ride along with it.
 */
export function changeRegisterControl(
  values: RegisterControlValues,
  field: RegisterControlField,
  value: string,
): RegisterControlValues {
  if (field === "project" && value !== values.project) {
    return { ...values, project: value, from: "", to: "" };
  }
  return { ...values, [field]: value };
}
