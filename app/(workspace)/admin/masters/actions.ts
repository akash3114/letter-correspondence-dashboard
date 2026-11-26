"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { Prisma } from "@/generated/prisma/client";
import { logAudit } from "@/lib/audit";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/authz";
import {
  isMasterKind,
  masterSchema,
  type MasterFormState,
} from "@/lib/master-data";
import { isUuid } from "@/lib/matters";

class InvalidEntityError extends Error {}

export async function saveMaster(
  _previous: MasterFormState,
  formData: FormData,
): Promise<MasterFormState> {
  const user = await requireUser();
  if (user.role.key !== "SUPER_ADMIN" || !can(user, "configure")) {
    throw new Error("You do not have permission to manage master data.");
  }

  const kind = formData.get("kind");
  const id = formData.get("id");
  const values = Object.fromEntries(
    [...formData.entries()].filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
  if (
    typeof kind !== "string" ||
    !isMasterKind(kind) ||
    (id && (typeof id !== "string" || !isUuid(id)))
  ) {
    return { message: "Invalid record. Return to master data and try again." };
  }
  const parsed = masterSchema.safeParse({
    kind,
    name: formData.get("name"),
    code: formData.get("code"),
    entityId: formData.get("entityId"),
    partyKind: formData.get("partyKind"),
    section: formData.get("section") ?? "",
    state: formData.get("state") ?? "",
    chainage: formData.get("chainage") ?? "",
    nhNumber: formData.get("nhNumber") ?? "",
    tollPlaza: formData.get("tollPlaza") ?? "",
    lengthKm: formData.get("lengthKm") ?? "",
    isActive: formData.get("isActive") === "on",
    isClosureDocument: formData.get("isClosureDocument") === "on",
  });
  if (!parsed.success) {
    const errors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      errors[String(issue.path[0])] ??= issue.message;
    }
    return {
      message: "Please correct the highlighted fields.",
      errors,
      values,
    };
  }

  const { db } = await import("@/lib/db");
  try {
    const input = parsed.data;
    await db.$transaction(async (tx) => {
      let before: unknown;
      let after: { id: string };
      if (input.kind === "entities") {
        const data = {
          name: input.name,
          code: input.code,
          isActive: input.isActive,
        };
        before = id
          ? await tx.entity.findUniqueOrThrow({ where: { id: String(id) } })
          : null;
        after = id
          ? await tx.entity.update({ where: { id: String(id) }, data })
          : await tx.entity.create({ data });
      } else if (input.kind === "projects") {
        const entity = await tx.entity.findUnique({
          where: { id: input.entityId },
        });
        if (!entity?.isActive) throw new InvalidEntityError();
        const data = {
          name: input.name,
          code: input.code,
          isActive: input.isActive,
          entityId: input.entityId,
          section: input.section || null,
          state: input.state || null,
          chainage: input.chainage || null,
          nhNumber: input.nhNumber || null,
          tollPlaza: input.tollPlaza || null,
          lengthKm: input.lengthKm || null,
        };
        before = id
          ? await tx.project.findUniqueOrThrow({ where: { id: String(id) } })
          : null;
        after = id
          ? await tx.project.update({ where: { id: String(id) }, data })
          : await tx.project.create({ data });
      } else if (input.kind === "parties") {
        const data = {
          name: input.name,
          kind: input.partyKind,
          isActive: input.isActive,
        };
        before = id
          ? await tx.party.findUniqueOrThrow({ where: { id: String(id) } })
          : null;
        after = id
          ? await tx.party.update({ where: { id: String(id) }, data })
          : await tx.party.create({ data });
      } else if (input.kind === "claim-types") {
        const data = {
          name: input.name,
          code: input.code,
          isActive: input.isActive,
        };
        before = id
          ? await tx.claimType.findUniqueOrThrow({ where: { id: String(id) } })
          : null;
        after = id
          ? await tx.claimType.update({ where: { id: String(id) }, data })
          : await tx.claimType.create({ data });
      } else {
        const data = {
          name: input.name,
          isActive: input.isActive,
          isClosureDocument: input.isClosureDocument,
        };
        before = id
          ? await tx.documentType.findUniqueOrThrow({
              where: { id: String(id) },
            })
          : null;
        after = id
          ? await tx.documentType.update({ where: { id: String(id) }, data })
          : await tx.documentType.create({ data });
      }
      await logAudit(tx, {
        userId: user.id,
        action: id ? "master.updated" : "master.created",
        entityType: input.kind,
        entityId: after.id,
        before: before ? JSON.parse(JSON.stringify(before)) : undefined,
        after: JSON.parse(JSON.stringify(after)),
      });
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return {
        message:
          "A record with that code or name already exists. Use a unique value.",
        values,
      };
    }
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2025"
    ) {
      return {
        message:
          "This record no longer exists. Return to the list and refresh.",
      };
    }
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2003"
    ) {
      return {
        message:
          "This change conflicts with existing records. Check the selected entity and try again.",
        values,
      };
    }
    if (error instanceof InvalidEntityError) {
      return {
        message: "Please correct the highlighted fields.",
        errors: { entityId: "Select an active entity." },
        values,
      };
    }
    throw error;
  }
  revalidatePath("/admin/masters");
  redirect(`/admin/masters/${kind}?saved=1`);
}
