import { z } from "zod";
import type {
  Action,
  ApprovalMode,
  ApprovalTargetKind,
  StatusCategory,
} from "@/generated/prisma/client";
import { workflowLayoutSchema } from "@/lib/workflow-graph";
import type { CurrentUser } from "@/lib/auth";
import {
  ACTION_VALUES,
  workflowRoutingSchema,
  type WorkflowRouting,
} from "@/lib/workflow-routing";

/** Runtime mirror of the Action enum. */
export { ACTION_VALUES };

/**
 * Pure Phase 3 configuration rules. Nothing in this module touches the
 * database, so the same validation is used by Server Actions, pages and unit
 * tests. All persistence stays in the Server Action layer.
 */

const name = z.string().trim().min(1, "Enter a name.").max(120);
const label = z.string().trim().min(1, "Enter a label.").max(200);
const optionalId = z.uuid().optional();

export const statusSchema = z.object({
  id: optionalId,
  name,
  category: z.enum(["OPEN", "CLOSED"]),
  isInitial: z.boolean(),
  isActive: z.boolean(),
  sortOrder: z.coerce.number().int().min(0).max(10_000),
});

export const transitionSchema = z.object({
  id: optionalId,
  fromStatusId: z.uuid("Select a from status."),
  toStatusId: z.uuid("Select a to status."),
  actionKey: z.enum(ACTION_VALUES),
  label,
  requiresRemarks: z.boolean(),
  requiresClosureDocument: z.boolean(),
  requiresSupportingDocument: z.boolean(),
  approvalMode: z.enum(["ALL", "ANY", "ONE"]),
  isActive: z.boolean(),
  roleIds: z.array(z.uuid()),
});

const optionalDay = z.preprocess(
  (value) => (value === "" || value === null ? null : value),
  z.coerce.number().int().min(0).max(3650).nullable(),
);

export const ageingBucketSchema = z
  .object({
    id: optionalId,
    label,
    minDays: z.coerce.number().int().min(0).max(3650),
    maxDays: optionalDay,
    sortOrder: z.coerce.number().int().min(0).max(10_000),
  })
  .refine(
    (bucket) => bucket.maxDays === null || bucket.maxDays >= bucket.minDays,
    {
      message: "Maximum days must not be less than minimum days.",
      path: ["maxDays"],
    },
  );

export const departmentSchema = z.object({
  id: optionalId,
  name,
  code: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]{1,50}$/, "Use letters, numbers, - or _ (max 50).")
    .optional(),
  isActive: z.boolean(),
});

export const customRoleSchema = z.object({
  id: optionalId,
  key: z
    .string()
    .trim()
    .regex(
      /^[A-Z][A-Z0-9_]{1,49}$/,
      "Use uppercase letters, numbers and _ (2-50).",
    )
    .refine(
      (value) => !["SUPER_ADMIN", "HO_USER", "PROJECT_MANAGER"].includes(value),
      "System role keys are reserved.",
    ),
  name,
  isActive: z.boolean(),
  actionKeys: z.array(z.enum(ACTION_VALUES)),
});

export const customRoleScopeGrantsSchema = z.array(
  z.object({
    effect: z.enum(["ALLOW", "DENY"]),
    entityId: z.uuid().nullable().optional(),
    projectId: z.uuid().nullable().optional(),
    claimTypeId: z.uuid().nullable().optional(),
    actions: z
      .array(z.enum(ACTION_VALUES))
      .min(1, "A scope grant needs at least one action.")
      .refine(
        (actions) => actions.every((action) => action !== "configure"),
        "Custom roles cannot grant configure.",
      ),
  }),
);

export const approvalTargetSchema = z
  .object({
    id: optionalId,
    transitionId: z.uuid(),
    kind: z.enum(["SYSTEM_ROLE", "CUSTOM_ROLE", "DEPARTMENT", "USER"]),
    systemRoleId: z.uuid().optional(),
    customRoleId: z.uuid().optional(),
    departmentId: z.uuid().optional(),
    userId: z.uuid().optional(),
    isActive: z.boolean(),
  })
  .superRefine((target, context) => {
    const required =
      target.kind === "SYSTEM_ROLE"
        ? target.systemRoleId
        : target.kind === "CUSTOM_ROLE"
          ? target.customRoleId
          : target.kind === "DEPARTMENT"
            ? target.departmentId
            : target.userId;
    if (!required) {
      context.addIssue({
        code: "custom",
        path: ["target"],
        message: `Select a ${target.kind.toLowerCase()} target.`,
      });
    }
  });

export const workflowConditionSchema = z.object({
  id: optionalId,
  transitionId: z.uuid(),
  projectId: z.uuid().optional(),
  documentTypeId: z.uuid().optional(),
  isActive: z.boolean(),
});

export type ApprovalTargetIdentity = {
  kind: ApprovalTargetKind;
  systemRoleId: string | null;
  customRoleId: string | null;
  departmentId: string | null;
  userId: string | null;
};

export type ApprovalCandidate = {
  id: string;
  roleId: string;
  departmentId?: string | null;
  customRoleId?: string | null;
};

export const publishedWorkflowSnapshotSchema = z.object({
  layout: workflowLayoutSchema.optional(),
  routing: workflowRoutingSchema.optional(),
  statuses: z.array(
    z.object({
      id: z.string().min(1),
      name: z.string(),
      category: z.enum(["OPEN", "CLOSED"]),
      isInitial: z.boolean().default(false),
      isActive: z.boolean(),
      sortOrder: z.number().int().default(0),
    }),
  ),
  transitions: z.array(
    z.object({
      id: z.string().min(1),
      fromStatusId: z.string().min(1),
      toStatusId: z.string().min(1),
      actionKey: z.enum(ACTION_VALUES),
      label: z.string(),
      requiresRemarks: z.boolean(),
      requiresClosureDocument: z.boolean(),
      requiresSupportingDocument: z.boolean(),
      approvalMode: z.enum(["ALL", "ANY", "ONE"]),
      isActive: z.boolean(),
      allowedRoles: z.array(
        z.object({
          id: z.string().min(1),
          key: z.enum(["SUPER_ADMIN", "PROJECT_MANAGER", "HO_USER"]),
        }),
      ),
    }),
  ),
  targets: z.array(
    z.object({
      id: z.string().min(1).optional(),
      transitionId: z.string().min(1),
      kind: z.enum(["SYSTEM_ROLE", "CUSTOM_ROLE", "DEPARTMENT", "USER"]),
      systemRoleId: z.string().min(1).nullable(),
      customRoleId: z.string().min(1).nullable(),
      departmentId: z.string().min(1).nullable(),
      userId: z.string().min(1).nullable(),
      isActive: z.boolean(),
    }),
  ),
  conditions: z.array(
    z.object({
      transitionId: z.string().min(1),
      projectId: z.string().min(1).nullable(),
      documentTypeId: z.string().min(1).nullable(),
      isActive: z.boolean(),
    }),
  ),
  roles: z
    .array(
      z.object({
        id: z.string().min(1),
        permissions: z.array(z.object({ action: z.enum(ACTION_VALUES) })),
      }),
    )
    .default([]),
  customRoles: z
    .array(
      z.object({
        id: z.string().min(1),
        isActive: z.boolean(),
        permissions: z.array(z.object({ action: z.enum(ACTION_VALUES) })),
        scopeGrants: z.array(
          z.object({
            effect: z.enum(["ALLOW", "DENY"]),
            entityId: z.string().min(1).nullable(),
            projectId: z.string().min(1).nullable(),
            claimTypeId: z.string().min(1).nullable(),
            actions: z.array(z.enum(ACTION_VALUES)),
          }),
        ),
      }),
    )
    .default([]),
});

export type PublishedWorkflowSnapshot = z.infer<
  typeof publishedWorkflowSnapshotSchema
>;

export function parsePublishedWorkflowSnapshot(
  value: unknown,
): PublishedWorkflowSnapshot | null {
  const parsed = publishedWorkflowSnapshotSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function workflowLayoutFromSnapshot(value: unknown) {
  const parsed = z
    .object({ layout: workflowLayoutSchema.optional() })
    .passthrough()
    .safeParse(value);
  return parsed.success ? (parsed.data.layout ?? null) : null;
}

/** Extract the optional dynamic routing graph without rejecting legacy snapshots. */
/**
 * Runtime precedence for the workflow version a claim is actually executing:
 * the instance pin wins over the matter pin, which wins over the latest
 * published fallback (represented by null here).
 */
export function resolveExecutingWorkflowVersion(input: {
  instanceVersionId?: string | null;
  matterVersionId?: string | null;
}): string | null {
  return input.instanceVersionId ?? input.matterVersionId ?? null;
}

export function workflowRoutingFromSnapshot(
  value: unknown,
): WorkflowRouting | null {
  const parsed = z
    .object({ routing: workflowRoutingSchema.optional() })
    .passthrough()
    .safeParse(value);
  return parsed.success ? (parsed.data.routing ?? null) : null;
}

/**
 * Apply the permissions and grants captured in a published snapshot, so an
 * in-flight matter is authorized against the configuration it was pinned to.
 */
export function userAtPublishedSnapshot(
  user: CurrentUser,
  snapshot: PublishedWorkflowSnapshot,
): CurrentUser {
  if (snapshot.roles.length === 0) return user;
  const systemRole = snapshot.roles.find((role) => role.id === user.role.id);
  const customRole = snapshot.customRoles.find(
    (role) => role.id === user.customRoleId && role.isActive,
  );
  if (!systemRole) return user;
  return {
    ...user,
    role: {
      ...user.role,
      permissions: [
        ...systemRole.permissions,
        ...(customRole?.permissions ?? []),
      ],
    },
    scopeGrants: [
      ...(user.personalScopeGrants ?? user.scopeGrants),
      ...(customRole?.scopeGrants ?? []),
    ],
  };
}

/** Named targets are User IDs; role/department targets match current membership. */
export function targetMatchesUser(
  target: ApprovalTargetIdentity,
  user: ApprovalCandidate,
): boolean {
  switch (target.kind) {
    case "SYSTEM_ROLE":
      return target.systemRoleId === user.roleId;
    case "CUSTOM_ROLE":
      return (
        Boolean(target.customRoleId) &&
        target.customRoleId === user.customRoleId
      );
    case "DEPARTMENT":
      return (
        Boolean(target.departmentId) &&
        target.departmentId === user.departmentId
      );
    case "USER":
      return target.userId === user.id;
    default:
      return false;
  }
}

/**
 * Parallel (ALL) needs a distinct approval from every eligible identity; any
 * one approval satisfies ANY/ONE. ONE is additionally constrained to a single
 * configured target by `validateApprovalConfiguration`.
 */
export function evaluateApprovals(
  mode: ApprovalMode,
  eligibleUserIds: readonly string[],
  approvalUserIds: readonly string[],
): { satisfied: boolean; remaining: number } {
  const eligible = new Set(eligibleUserIds);
  const approved = new Set(approvalUserIds.filter((id) => eligible.has(id)));
  if (mode === "ALL") {
    const remaining = [...eligible].filter((id) => !approved.has(id)).length;
    return { satisfied: remaining === 0, remaining };
  }
  return {
    satisfied: approved.size > 0,
    remaining: approved.size > 0 ? 0 : 1,
  };
}

export function validateApprovalConfiguration(
  mode: ApprovalMode,
  targets: readonly ApprovalTargetIdentity[],
): string[] {
  const active = targets;
  const messages: string[] = [];
  if (active.length === 0) {
    messages.push("An approval pattern needs at least one approval target.");
    return messages;
  }
  if (mode === "ONE" && active.length !== 1) {
    messages.push("The ONE approval pattern requires exactly one target.");
  }
  if (mode === "ALL") {
    const named = active.filter((target) => target.kind === "USER");
    if (new Set(named.map((target) => target.userId)).size !== named.length) {
      messages.push("Named approval targets must be distinct users.");
    }
  }
  return messages;
}

export type ClosedTransition = {
  fromCategory: StatusCategory;
  toCategory: StatusCategory;
  actionKey: Action;
};

export type ClosedTransitionEffect = {
  closedAt: "set" | "clear" | "keep";
  resetAgeing: boolean;
};

/**
 * Only an authorized HO reopen (the `reopen` action) clears closure and
 * restarts ageing. A PM's `reopen_request` keeps the matter closed even when a
 * custom configuration targets an OPEN status.
 */
export function closedTransitionEffect(
  input: ClosedTransition,
): ClosedTransitionEffect {
  if (input.toCategory === "CLOSED" && input.fromCategory !== "CLOSED") {
    return { closedAt: "set", resetAgeing: false };
  }
  if (input.fromCategory === "CLOSED" && input.toCategory === "CLOSED") {
    return { closedAt: "keep", resetAgeing: false };
  }
  if (input.fromCategory === "CLOSED" && input.actionKey === "reopen") {
    return { closedAt: "clear", resetAgeing: true };
  }
  if (input.fromCategory === "CLOSED") {
    return { closedAt: "keep", resetAgeing: false };
  }
  return { closedAt: "keep", resetAgeing: false };
}

/** Completion submission accepts only a clean document on the same matter. */
export function isEligibleSupportingDocument(
  document: { scanStatus: string; matterId: string },
  matterId: string,
): boolean {
  return document.matterId === matterId && document.scanStatus === "CLEAN";
}

export type HistoryUsage = {
  matterCount: number;
  workflowEventCount: number;
};

/** Config edits may deactivate a used status but must not rewrite its identity. */
export function validateStatusHistoryProtection(
  change: { name?: string; category?: StatusCategory },
  previous: { name: string; category: StatusCategory },
  usage: HistoryUsage,
): string[] {
  if (usage.matterCount === 0 && usage.workflowEventCount === 0) return [];
  const messages: string[] = [];
  if (change.name !== undefined && change.name !== previous.name) {
    messages.push(
      "A status used by matters or workflow events cannot be renamed.",
    );
  }
  if (change.category !== undefined && change.category !== previous.category) {
    messages.push(
      "A status used by matters or workflow events cannot change category.",
    );
  }
  return messages;
}

export const SETTING_DEFINITIONS = {
  sessionIdleTimeoutSeconds: {
    schema: z.coerce.number().int().min(60).max(604_800),
    description: "Server-enforced idle timeout in seconds.",
  },
  loginFailureThreshold: {
    schema: z.coerce.number().int().min(1).max(100),
    description: "Failed sign-ins before a temporary lockout.",
  },
  loginLockoutSeconds: {
    schema: z.coerce.number().int().min(60).max(604_800),
    description: "Temporary lockout duration in seconds.",
  },
  maxFileSizeBytes: {
    schema: z.coerce
      .number()
      .int()
      .min(1024)
      .max(200 * 1024 * 1024),
    description:
      "Configured upload ceiling in bytes (runtime enforcement pending Phase 4).",
  },
  allowedFileExtensions: {
    schema: z
      .array(
        z
          .string()
          .trim()
          .toLowerCase()
          .regex(/^[a-z0-9]{1,10}$/, "Use 1-10 letters or digits."),
      )
      .min(1)
      .max(20),
    description:
      "Allowed upload extensions (runtime enforcement pending Phase 4).",
  },
  futureDatePolicy: {
    schema: z.enum(["warn", "block"]),
    description:
      "Handling of future letter dates (runtime enforcement pending Phase 4).",
  },
} as const;

export type SettingKey = keyof typeof SETTING_DEFINITIONS;

export function isSettingKey(value: string): value is SettingKey {
  return Object.hasOwn(SETTING_DEFINITIONS, value);
}

/** Parse a setting submitted as a JSON string in a form field. */
export function parseSettingInput(
  key: SettingKey,
  raw: string,
): { ok: true; value: unknown } | { ok: false; message: string } {
  let candidate: unknown;
  try {
    candidate = JSON.parse(raw);
  } catch (error) {
    if (error instanceof SyntaxError) {
      return { ok: false, message: "Enter valid JSON." };
    }
    throw error;
  }
  const parsed = parseSettingValue(key, candidate);
  return parsed.ok
    ? { ok: true, value: parsed.value }
    : { ok: false, message: parsed.message };
}

export type SettingValue<K extends SettingKey> = z.infer<
  (typeof SETTING_DEFINITIONS)[K]["schema"]
>;

/** Parse a setting's JSON value using its registered schema. */
export function parseSettingValue<K extends SettingKey>(
  key: K,
  value: unknown,
): { ok: true; value: SettingValue<K> } | { ok: false; message: string } {
  const parsed = SETTING_DEFINITIONS[key].schema.safeParse(value);
  if (parsed.success) {
    return { ok: true, value: parsed.data as SettingValue<K> };
  }
  return {
    ok: false,
    message: parsed.error.issues[0]?.message ?? "Invalid setting value.",
  };
}
