import type { RegisterColumnKey, RegisterFilters } from "@/lib/matters";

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
  columns: readonly RegisterColumnKey[],
): string {
  const params = registerFilterParams(formData);
  params.set("cols", columns.join(","));
  const query = params.toString();
  return query ? `${basePath}?${query}` : basePath;
}

/** The register filters that are edited as selects in the filter form. */
export type RegisterControlValues = Pick<
  RegisterFilters,
  "project" | "type" | "status" | "from" | "to"
>;

export type RegisterControlField = keyof RegisterControlValues;

export function registerControlValues(
  filters: RegisterFilters,
): RegisterControlValues {
  return {
    project: filters.project,
    type: filters.type,
    status: filters.status,
    from: filters.from,
    to: filters.to,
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
