"use server";

import { revalidatePath } from "next/cache";
import { Prisma } from "@/generated/prisma/client";
import { logAudit } from "@/lib/audit";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/authz";
import { isSettingKey, parseSettingInput } from "@/lib/workflow-config";

export type SettingFormState = {
  message?: string;
  errors?: Record<string, string>;
  values?: Record<string, string>;
};

function jsonSafe(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

/** Only registered keys may be edited; secrets are never stored as settings. */
export async function saveSetting(
  _previous: SettingFormState,
  formData: FormData,
): Promise<SettingFormState> {
  const user = await requireUser();
  if (user.role.key !== "SUPER_ADMIN" || !can(user, "configure")) {
    throw new Error("You do not have permission to manage system settings.");
  }
  const key = formData.get("key");
  const raw = formData.get("value");
  const values =
    typeof key === "string" && typeof raw === "string"
      ? { key, value: raw }
      : undefined;
  if (
    typeof key !== "string" ||
    !isSettingKey(key) ||
    typeof raw !== "string"
  ) {
    return { message: "Unknown setting.", values };
  }
  const parsed = parseSettingInput(key, raw);
  if (!parsed.ok) {
    return {
      message: parsed.message,
      errors: { value: parsed.message },
      values,
    };
  }

  const { db } = await import("@/lib/db");
  await db.$transaction(async (tx) => {
    const before = await tx.setting.findUnique({ where: { key } });
    const after = await tx.setting.upsert({
      where: { key },
      create: { key, value: jsonSafe(parsed.value) },
      update: { value: jsonSafe(parsed.value) },
    });
    await logAudit(tx, {
      userId: user.id,
      action: "setting.updated",
      entityType: "Setting",
      entityId: key,
      before: before ? jsonSafe(before.value) : undefined,
      after: jsonSafe(after.value),
    });
  });
  revalidatePath("/admin/settings");
  return { message: "Setting saved." };
}
