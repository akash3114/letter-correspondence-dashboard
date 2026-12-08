import "server-only";

import type { CurrentUser } from "@/lib/auth";
import { can, scopeWhere } from "@/lib/authz";
import {
  classifyUploadError,
  discardStagedUploads,
  type FutureDateWarning,
  type ParsedLetterUpload,
} from "@/lib/claims/upload";
import {
  classifyDbErrorStatus,
  describeDbError,
  discardWrittenUploads,
  insertUploadedLetter,
  refreshLatestLetter,
} from "@/lib/claims/write";
import {
  CLOSED_MATTER_MESSAGE,
  getEditableMatterState,
  isUuid,
} from "@/lib/matters";
import type { SavedUpload } from "@/lib/uploads/staging";

export type LetterUploadFailure = {
  ok: false;
  status: 400 | 403 | 409 | 413 | 500;
  message: string;
  fieldErrors?: Record<string, string>;
};

export type LetterUploadSuccess = {
  ok: true;
  matterId: string;
  warnings: FutureDateWarning[];
};

export type LetterUploadResult = LetterUploadSuccess | LetterUploadFailure;

async function discardUploads(
  upload: ParsedLetterUpload,
  written: readonly SavedUpload[] = [],
): Promise<void> {
  await Promise.allSettled([
    discardStagedUploads(upload.files),
    discardWrittenUploads(written),
  ]);
}

/**
 * Adds one parsed, staged letter to an existing matter. View/create scope,
 * closed-state, reference ownership and document-type checks mirror the
 * Server Action path; the transaction and cleanup are owned here.
 */
export async function addLetterFromUpload(
  user: CurrentUser,
  matterId: string,
  upload: ParsedLetterUpload,
): Promise<LetterUploadResult> {
  const warnings = upload.futureDateWarnings ?? [];

  if (!isUuid(matterId)) {
    await discardUploads(upload);
    return { ok: false, status: 400, message: "This claim does not exist." };
  }

  const editable = await getEditableMatterState(user, matterId);
  if (!editable) {
    await discardUploads(upload);
    return { ok: false, status: 403, message: "This claim does not exist." };
  }
  if (editable.status.category === "CLOSED" || editable.closedAt) {
    await discardUploads(upload);
    return {
      ok: false,
      status: 409,
      message: CLOSED_MATTER_MESSAGE,
    };
  }

  const { db } = await import("@/lib/db");
  const matter = await db.matter.findFirst({
    where: { AND: [{ id: matterId }, scopeWhere(user, "create")] },
    select: {
      id: true,
      number: true,
      projectId: true,
      entityId: true,
      claimTypeId: true,
      project: { select: { code: true } },
      entity: { select: { code: true } },
      correspondence: { select: { id: true } },
    },
  });

  if (!matter) {
    await discardUploads(upload);
    return { ok: false, status: 403, message: "This claim does not exist." };
  }
  if (
    !(await can(user, "create", {
      entityId: matter.entityId,
      projectId: matter.projectId,
      claimTypeId: matter.claimTypeId,
    }))
  ) {
    await discardUploads(upload);
    return {
      ok: false,
      status: 403,
      message: "You do not have permission to add documents here.",
    };
  }

  const letterIds = new Set(matter.correspondence.map((row) => row.id));
  if (
    upload.letter.referencedCorrespondenceIds.some((id) => !letterIds.has(id))
  ) {
    await discardUploads(upload);
    return {
      ok: false,
      status: 400,
      message: "Only letters from this matter can be referenced.",
      fieldErrors: {
        referencedCorrespondenceIds:
          "Only letters from this matter can be referenced.",
      },
    };
  }

  const letterType = isUuid(upload.letter.letterTypeId)
    ? await db.documentType.findFirst({
        where: { id: upload.letter.letterTypeId, isActive: true },
        select: { id: true },
      })
    : null;
  if (!letterType) {
    await discardUploads(upload);
    return {
      ok: false,
      status: 400,
      message: "Select a letter type.",
      fieldErrors: { letterTypeId: "Select a letter type." },
    };
  }

  const written: SavedUpload[] = [];
  try {
    await db.$transaction(
      async (tx) => {
        await insertUploadedLetter(tx, {
          matterId: matter.id,
          userId: user.id,
          letter: upload.letter,
          files: upload.files ?? [],
          paths: {
            entityCode: matter.entity.code,
            projectCode: matter.project.code,
            matterNumber: matter.number,
            matterId: matter.id,
          },
          written,
          futureDateWarnings: warnings,
        });
        await refreshLatestLetter(tx, matter.id, user.id);
      },
      { timeout: 60_000 },
    );
  } catch (error) {
    await discardUploads(upload, written);
    const uploadFailure = classifyUploadError(error);
    if (uploadFailure) {
      return {
        ok: false,
        status: uploadFailure.status,
        message: uploadFailure.message,
      };
    }
    return {
      ok: false,
      status: classifyDbErrorStatus(error),
      message: describeDbError(error),
    };
  }

  return { ok: true, matterId: matter.id, warnings };
}
