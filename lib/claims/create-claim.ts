import "server-only";

import { Prisma } from "@/generated/prisma/client";
import { logAudit } from "@/lib/audit";
import type { CurrentUser } from "@/lib/auth";
import { can, canAny, projectScopeWhere } from "@/lib/authz";
import {
  classifyUploadError,
  discardStagedUploads,
  type FutureDateWarning,
  type ParsedClaimUpload,
} from "@/lib/claims/upload";
import {
  classifyDbErrorStatus,
  describeDbError,
  discardWrittenUploads,
  insertUploadedLetter,
  refreshLatestLetter,
} from "@/lib/claims/write";
import {
  formatMatterNumber,
  matterNumberPrefix,
  nextMatterSequence,
} from "@/lib/matter-number";
import { resolveMatterAssignments } from "@/lib/matter-assignments";
import type { SavedUpload } from "@/lib/uploads/staging";
import { toUtcDate } from "@/lib/validation/shared";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ClaimUploadFailure = {
  ok: false;
  status: 400 | 403 | 409 | 413 | 500;
  message: string;
  fieldErrors?: Record<string, string>;
};

export type ClaimUploadSuccess = {
  ok: true;
  matterId: string;
  warnings: FutureDateWarning[];
};

export type ClaimUploadResult = ClaimUploadSuccess | ClaimUploadFailure;

function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

async function discardUploads(
  upload: ParsedClaimUpload,
  written: readonly SavedUpload[] = [],
): Promise<void> {
  await Promise.allSettled([
    discardStagedUploads(upload.letters.flatMap((letter) => letter.files)),
    discardWrittenUploads(written),
  ]);
}

/**
 * Persists a parsed claim upload. The caller has already streamed and staged
 * the files and validated the field/date shape. Permission, scope, assignment,
 * letter-type and number checks are repeated here because this function is the
 * data boundary, not the route.
 *
 * Staged files and promoted document files are discarded on every failure,
 * including a rolled-back transaction; audit events and rows are written in
 * the same transaction.
 */
export async function createClaimFromUpload(
  user: CurrentUser,
  upload: ParsedClaimUpload,
): Promise<ClaimUploadResult> {
  const warnings = upload.letters.flatMap(
    (letter) => letter.futureDateWarnings ?? [],
  );

  if (!(await canAny(user, "create"))) {
    await discardUploads(upload);
    return {
      ok: false,
      status: 403,
      message: "You do not have permission to create claims.",
    };
  }

  if (upload.letters.length === 0) {
    await discardUploads(upload);
    return {
      ok: false,
      status: 400,
      message: "Attach at least one document to the claim.",
    };
  }

  const { db } = await import("@/lib/db");
  const matter = upload.matter;
  const project = isUuid(matter.projectId)
    ? await db.project.findFirst({
        where: {
          AND: [
            { id: matter.projectId, isActive: true },
            projectScopeWhere(user, "create"),
          ],
        },
        select: {
          id: true,
          code: true,
          entityId: true,
          entity: { select: { code: true } },
        },
      })
    : null;

  if (!project) {
    await discardUploads(upload);
    return {
      ok: false,
      status: 400,
      message: "Select an active project.",
      fieldErrors: { projectId: "Select an active project." },
    };
  }

  if (
    !(await can(user, "create", {
      entityId: project.entityId,
      projectId: project.id,
      claimTypeId: matter.claimTypeId,
    }))
  ) {
    await discardUploads(upload);
    return {
      ok: false,
      status: 403,
      message: "You do not have permission to create claims in this project.",
      fieldErrors: {
        projectId:
          "You do not have permission to create claims in this project.",
      },
    };
  }

  const assignments = await resolveMatterAssignments(
    {
      priority: matter.priority,
      ownerUserId: matter.ownerUserId,
      hoHandlerUserId: matter.hoHandlerUserId,
      dueDate: matter.dueDate,
    },
    {
      entityId: project.entityId,
      projectId: project.id,
      claimTypeId: matter.claimTypeId,
    },
  );
  if (!assignments.ok) {
    await discardUploads(upload);
    return {
      ok: false,
      status: 400,
      message: "Please fix the highlighted fields and try again.",
      fieldErrors: assignments.fieldErrors,
    };
  }

  const [initialStatus, letterTypes] = await Promise.all([
    db.status.findFirst({
      where: { isInitial: true, category: "OPEN", isActive: true },
      orderBy: { sortOrder: "asc" },
      select: { id: true },
    }),
    db.documentType.findMany({
      where: {
        id: {
          in: upload.letters
            .map((letter) => letter.letter.letterTypeId)
            .filter(isUuid),
        },
        isActive: true,
      },
      select: { id: true },
    }),
  ]);

  if (!initialStatus) {
    await discardUploads(upload);
    return {
      ok: false,
      status: 500,
      message:
        "No initial Open status is configured. Ask an administrator to set up statuses.",
    };
  }

  const validLetterTypes = new Set(letterTypes.map((type) => type.id));
  const letterTypeErrors: Record<string, string> = {};
  upload.letters.forEach((entry, index) => {
    if (!validLetterTypes.has(entry.letter.letterTypeId)) {
      letterTypeErrors[`letters.${index}.letterTypeId`] =
        "Select a document type.";
    }
  });
  if (Object.keys(letterTypeErrors).length > 0) {
    await discardUploads(upload);
    return {
      ok: false,
      status: 400,
      message: "Please fix the highlighted fields and try again.",
      fieldErrors: letterTypeErrors,
    };
  }

  const claimedAmount =
    matter.claimedAmountCrore ?? matter.initialClaimedAmountCrore;
  if (claimedAmount === undefined) {
    await discardUploads(upload);
    return {
      ok: false,
      status: 400,
      message: "This field is required.",
      fieldErrors: { claimedAmountCrore: "This field is required." },
    };
  }

  const approvedAmount = matter.approvedAmountCrore ?? BigInt(0);
  const receivedAmount = matter.receivedAmountCrore ?? BigInt(0);
  const year = new Date().getFullYear();
  const prefix = matterNumberPrefix(project.code, year);
  const ageingStartDate = toUtcDate(
    [...upload.letters].map((entry) => entry.letter.letterDate).sort()[0]!,
  );

  let matterId: string | undefined;

  // Retry only a number collision that happened before any file was promoted.
  for (let attempt = 0; attempt < 3 && !matterId; attempt += 1) {
    const written: SavedUpload[] = [];
    try {
      matterId = await db.$transaction(
        async (tx) => {
          const existing = await tx.matter.findMany({
            where: { number: { startsWith: prefix } },
            select: { number: true },
          });
          const number = formatMatterNumber(
            project.code,
            year,
            nextMatterSequence(
              prefix,
              existing.map((row) => row.number),
            ),
          );
          const created = await tx.matter.create({
            data: {
              number,
              projectId: project.id,
              entityId: project.entityId,
              claimTypeId: matter.claimTypeId,
              subject: matter.subject,
              description: matter.description,
              remarks: matter.remarks,
              priority: assignments.priority,
              raisedById: matter.raisedById,
              raisedAgainstId: matter.raisedAgainstId,
              ownerUserId: assignments.ownerUserId,
              hoHandlerUserId: assignments.hoHandlerUserId,
              dueDate: assignments.dueDate,
              statusId: initialStatus.id,
              ageingStartDate,
              initialClaimedAmount: claimedAmount,
              currentClaimedAmount: claimedAmount,
              approvedAmount,
              settledAmount: receivedAmount,
              createdBy: user.id,
              updatedBy: user.id,
            },
            select: { id: true },
          });

          for (const entry of upload.letters) {
            await insertUploadedLetter(tx, {
              matterId: created.id,
              userId: user.id,
              letter: entry.letter,
              files: entry.files,
              paths: {
                entityCode: project.entity.code,
                projectCode: project.code,
                matterNumber: number,
                matterId: created.id,
              },
              written,
              futureDateWarnings: entry.futureDateWarnings,
            });
          }

          await refreshLatestLetter(tx, created.id, user.id);
          await logAudit(tx, {
            userId: user.id,
            action: "matter.create",
            entityType: "Matter",
            entityId: created.id,
            after: { number, letters: upload.letters.length },
          });

          return created.id;
        },
        { timeout: 60_000 },
      );
    } catch (error) {
      await discardWrittenUploads(written);
      const isNumberClash =
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002";
      if (isNumberClash && written.length === 0 && attempt < 2) {
        continue;
      }

      const staged = upload.letters.flatMap((letter) => letter.files);
      const uploadFailure = classifyUploadError(error);
      if (uploadFailure) {
        await discardStagedUploads(staged);
        return {
          ok: false,
          status: uploadFailure.status,
          message: uploadFailure.message,
        };
      }

      await discardStagedUploads(staged);
      return {
        ok: false,
        status: isNumberClash ? 409 : classifyDbErrorStatus(error),
        message: isNumberClash
          ? "A claim with this number already exists. Please try again."
          : describeDbError(error),
      };
    }
  }

  if (!matterId) {
    await discardUploads(upload);
    return {
      ok: false,
      status: 409,
      message: "A claim with this number already exists. Please try again.",
    };
  }

  return { ok: true, matterId, warnings };
}
