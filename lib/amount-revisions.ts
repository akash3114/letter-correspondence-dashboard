import "server-only";

import type { CurrentUser } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { can, scopeWhere } from "@/lib/authz";
import {
  CLOSED_MATTER_MESSAGE,
  getEditableMatterState,
  isUuid,
} from "@/lib/matters";
import { convertCroreToRupees } from "@/lib/money";

export type AmountField =
  | "currentClaimedAmount"
  | "approvedAmount"
  | "rejectedAmount"
  | "settledAmount";

export const AMOUNT_FIELDS: readonly AmountField[] = [
  "currentClaimedAmount",
  "approvedAmount",
  "rejectedAmount",
  "settledAmount",
];

export type AmountValues = Record<AmountField, bigint>;

export function isAmountField(value: string): value is AmountField {
  return (AMOUNT_FIELDS as readonly string[]).includes(value);
}

/**
 * Named entry point used by actions and tests. `initialClaimedAmount` is
 * deliberately absent from `AMOUNT_FIELDS`: it is set once at creation and can
 * never be revised.
 */
export function validateAmountChange(
  current: AmountValues,
  field: string,
  newValue: bigint,
): string | null {
  if (!isAmountField(field)) {
    return "The initial claimed amount is set once and cannot be revised.";
  }
  return validateAmountRules(current, field, newValue) ?? null;
}

/** Pure cross-field validation (PLAN.md §11). Money stays in bigint rupees. */
export function validateAmountRules(
  current: AmountValues,
  field: AmountField,
  newValue: bigint,
): string | undefined {
  const next: AmountValues = { ...current, [field]: newValue };

  if (Object.values(next).some((amount) => amount < BigInt(0))) {
    return "Amounts cannot be negative.";
  }

  if (next.approvedAmount > next.currentClaimedAmount) {
    return "Approved amount cannot exceed the current claimed amount.";
  }

  if (next.approvedAmount + next.rejectedAmount > next.currentClaimedAmount) {
    return "Approved and rejected amounts cannot exceed the current claimed amount.";
  }

  if (next.settledAmount > next.currentClaimedAmount) {
    return "Received amount cannot exceed the claimed amount.";
  }

  // Approved is optional on creation; when it is left at zero the revision
  // path must accept the same received amount the create path accepted.
  if (
    next.approvedAmount > BigInt(0) &&
    next.settledAmount > next.approvedAmount
  ) {
    return "Settled amount cannot exceed the approved amount.";
  }

  return undefined;
}

export type ReviseAmountInput = {
  field: string;
  valueCrore: string;
  reason: string;
};

export type ReviseAmountResult = { ok: true } | { ok: false; message: string };

/**
 * Audited, version-checked amount revision. Every read is scoped, and the
 * re-read, update, revision row and audit event share a single transaction.
 */
export async function reviseAmount(
  user: CurrentUser,
  matterId: string,
  input: ReviseAmountInput,
): Promise<ReviseAmountResult> {
  const reason = (input.reason ?? "").trim();
  if (!reason) {
    return {
      ok: false,
      message: "A reason is required for every amount revision.",
    };
  }

  const field = input.field;
  if (!isAmountField(field)) {
    return { ok: false, message: "Select an amount to revise." };
  }

  let newValue: bigint;
  try {
    newValue = convertCroreToRupees(input.valueCrore);
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof Error
          ? error.message
          : "Enter a valid amount in crore.",
    };
  }

  const state = await getEditableMatterState(user, matterId);
  if (!state) {
    return { ok: false, message: "This claim does not exist." };
  }
  if (state.status.category === "CLOSED") {
    return { ok: false, message: CLOSED_MATTER_MESSAGE };
  }
  if (
    !(await can(user, "edit", {
      entityId: state.entityId,
      projectId: state.projectId,
      claimTypeId: state.claimTypeId,
    }))
  ) {
    return {
      ok: false,
      message: "You do not have permission to edit this claim.",
    };
  }

  const { db } = await import("@/lib/db");

  return db.$transaction(async (tx): Promise<ReviseAmountResult> => {
    const matter = await tx.matter.findFirst({
      where: { AND: [{ id: matterId }, scopeWhere(user, "view")] },
      select: {
        id: true,
        version: true,
        status: { select: { category: true } },
        currentClaimedAmount: true,
        approvedAmount: true,
        rejectedAmount: true,
        settledAmount: true,
      },
    });

    if (!matter) {
      return { ok: false, message: "This claim does not exist." };
    }
    if (matter.status.category === "CLOSED") {
      return { ok: false, message: CLOSED_MATTER_MESSAGE };
    }
    if (matter.version !== state.version) {
      return {
        ok: false,
        message:
          "This claim changed since you opened it. Reload and try again.",
      };
    }

    const invalid = validateAmountRules(matter, field, newValue);
    if (invalid) {
      return { ok: false, message: invalid };
    }

    const oldValue = matter[field];
    await tx.matter.update({
      where: { id: matterId, version: state.version },
      data: {
        [input.field]: newValue,
        version: { increment: 1 },
        updatedBy: user.id,
      },
    });
    await tx.amountRevision.create({
      data: {
        matterId,
        field,
        oldValue,
        newValue,
        reason,
        userId: user.id,
      },
    });
    await logAudit(tx, {
      userId: user.id,
      action: "amount.revised",
      entityType: "Matter",
      entityId: matterId,
      before: {
        field: input.field,
        value: oldValue.toString(),
        version: state.version,
      },
      after: {
        field: input.field,
        value: newValue.toString(),
        version: state.version + 1,
      },
      meta: { reason },
    });

    return { ok: true };
  });
}

export type AmountRevisionRow = {
  id: string;
  field: AmountField;
  oldValue: string;
  newValue: string;
  reason: string;
  at: string;
  actor: string;
};

/** Scoped revision history for the Amount history tab. */
export async function listAmountRevisions(
  user: CurrentUser,
  matterId: string,
): Promise<AmountRevisionRow[]> {
  if (!isUuid(matterId)) return [];

  const { db } = await import("@/lib/db");
  const revisions = await db.amountRevision.findMany({
    where: { matterId, matter: scopeWhere(user, "view") },
    orderBy: { at: "desc" },
    take: 200,
    select: {
      id: true,
      field: true,
      oldValue: true,
      newValue: true,
      reason: true,
      at: true,
      user: { select: { displayName: true } },
    },
  });

  return revisions.map((revision) => ({
    id: revision.id,
    field: revision.field,
    oldValue: revision.oldValue.toString(),
    newValue: revision.newValue.toString(),
    reason: revision.reason,
    at: revision.at.toISOString(),
    actor: revision.user.displayName,
  }));
}
