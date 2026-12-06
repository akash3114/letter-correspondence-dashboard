import "server-only";

import { can, mergeEffectiveAccess } from "@/lib/authz";
import {
  MATTER_PRIORITIES,
  type MatterPriority,
} from "@/lib/validation/matter";
import { toUtcDate } from "@/lib/validation/shared";

export type MatterAssignmentInput = {
  priority?: string;
  ownerUserId?: string;
  hoHandlerUserId?: string;
  dueDate?: string;
};

export type MatterAssignmentScope = {
  entityId: string;
  projectId: string;
  claimTypeId: string;
};

export type MatterAssignmentValues = {
  priority: MatterPriority | null;
  ownerUserId: string | null;
  hoHandlerUserId: string | null;
  dueDate: Date | null;
};

export type ResolveMatterAssignmentsResult =
  | ({ ok: true } & MatterAssignmentValues)
  | { ok: false; fieldErrors: Record<string, string> };

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

function optionalText(value: string | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function parseUtcDate(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = toUtcDate(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10) === value ? date : null;
}

function isMatterPriority(value: string): value is MatterPriority {
  return (MATTER_PRIORITIES as readonly string[]).includes(value);
}

/**
 * Validate the optional matter assignments against the database and the
 * create scope. The owner only needs to be active; the HO handler must also
 * pass the same scoped `can(..., "verify", scope)` check used by the workflow,
 * including deny precedence and active custom-role grants.
 */
export async function resolveMatterAssignments(
  input: MatterAssignmentInput,
  scope: MatterAssignmentScope,
): Promise<ResolveMatterAssignmentsResult> {
  const fieldErrors: Record<string, string> = {};

  const priorityText = optionalText(input.priority);
  let priority: MatterPriority | null = null;
  if (priorityText) {
    if (isMatterPriority(priorityText)) {
      priority = priorityText;
    } else {
      fieldErrors.priority = "Select a valid priority.";
    }
  }

  const ownerUserId = optionalText(input.ownerUserId);
  const hoHandlerUserId = optionalText(input.hoHandlerUserId);

  const dueDateText = optionalText(input.dueDate);
  let dueDate: Date | null = null;
  if (dueDateText) {
    const parsed = parseUtcDate(dueDateText);
    if (!parsed) {
      fieldErrors.dueDate = "Enter a valid due date.";
    } else {
      dueDate = parsed;
    }
  }

  if (ownerUserId && !isUuid(ownerUserId)) {
    fieldErrors.ownerUserId = "Select an active owner.";
  }
  if (hoHandlerUserId && !isUuid(hoHandlerUserId)) {
    fieldErrors.hoHandlerUserId =
      "Select an active Head Office handler who can verify this project.";
  }

  if (Object.keys(fieldErrors).length > 0) {
    return { ok: false, fieldErrors };
  }

  const userIds = [
    ...new Set(
      [ownerUserId, hoHandlerUserId].filter((id): id is string => Boolean(id)),
    ),
  ];

  if (userIds.length === 0) {
    return {
      ok: true,
      priority,
      ownerUserId,
      hoHandlerUserId,
      dueDate,
    };
  }

  const { db } = await import("@/lib/db");
  const users = await db.user.findMany({
    where: { id: { in: userIds }, isActive: true },
    select: {
      id: true,
      role: {
        select: {
          key: true,
          permissions: { select: { action: true } },
        },
      },
      customRole: {
        select: {
          id: true,
          isActive: true,
          permissions: { select: { action: true } },
          scopeGrants: {
            select: {
              effect: true,
              entityId: true,
              projectId: true,
              claimTypeId: true,
              actions: true,
            },
          },
        },
      },
      scopeGrants: {
        select: {
          effect: true,
          entityId: true,
          projectId: true,
          claimTypeId: true,
          actions: true,
        },
      },
    },
  });
  const usersById = new Map(users.map((user) => [user.id, user]));

  if (ownerUserId && !usersById.has(ownerUserId)) {
    fieldErrors.ownerUserId = "Select an active owner.";
  }

  if (hoHandlerUserId) {
    const candidate = usersById.get(hoHandlerUserId);
    if (!candidate) {
      fieldErrors.hoHandlerUserId = "Select an active Head Office handler.";
    } else {
      const access = mergeEffectiveAccess({
        rolePermissions: candidate.role.permissions,
        personalScopeGrants: candidate.scopeGrants,
        customRole: candidate.customRole,
      });
      const eligible = can(
        {
          role: {
            key: candidate.role.key,
            permissions: access.permissions,
          },
          scopeGrants: access.scopeGrants,
        },
        "verify",
        scope,
      );
      if (!eligible) {
        fieldErrors.hoHandlerUserId =
          "Select an active Head Office handler who can verify this project.";
      }
    }
  }

  if (Object.keys(fieldErrors).length > 0) {
    return { ok: false, fieldErrors };
  }

  return {
    ok: true,
    priority,
    ownerUserId,
    hoHandlerUserId,
    dueDate,
  };
}
