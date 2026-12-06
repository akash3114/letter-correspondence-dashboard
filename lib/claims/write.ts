import "server-only";

import { randomUUID } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { logAudit } from "@/lib/audit";
import type { FutureDateWarning } from "@/lib/claims/upload";
import { discardStoredUpload } from "@/lib/storage";
import {
  commitStagedUpload,
  type SavedUpload,
  type StagedUpload,
} from "@/lib/uploads/staging";
import type { Correspondence } from "@/lib/validation/correspondence";
import { toUtcDate } from "@/lib/validation/shared";

type Tx = Prisma.TransactionClient;

export type LetterPaths = {
  entityCode: string;
  projectCode: string;
  matterNumber: string;
  matterId: string;
};

/**
 * Writes one correspondence row, its references, its staged files and its
 * audit event inside the caller's transaction. Final document paths are pushed
 * to `written` as soon as the bytes are promoted so the outer request can
 * discard them if the transaction later rolls back.
 */
export async function insertUploadedLetter(
  tx: Tx,
  args: {
    matterId: string;
    userId: string;
    letter: Correspondence;
    files: readonly StagedUpload[];
    paths: LetterPaths;
    written: SavedUpload[];
    futureDateWarnings?: readonly FutureDateWarning[];
  },
): Promise<string> {
  const { letter } = args;
  const correspondence = await tx.correspondence.create({
    data: {
      matterId: args.matterId,
      direction: letter.direction,
      referenceNo: letter.referenceNo,
      letterDate: toUtcDate(letter.letterDate),
      receivedSentDate: toUtcDate(letter.receivedSentDate),
      fromPartyId: letter.fromPartyId,
      toPartyId: letter.toPartyId,
      subject: letter.subject,
      summary: letter.summary,
      remarks: letter.remarks,
      statedAmount: letter.statedAmountCrore,
      createdBy: args.userId,
    },
    select: { id: true },
  });

  if (letter.referencedCorrespondenceIds.length > 0) {
    await tx.correspondenceReference.createMany({
      data: letter.referencedCorrespondenceIds.map((referencedId) => ({
        correspondenceId: correspondence.id,
        referencedCorrespondenceId: referencedId,
        matterId: args.matterId,
      })),
    });
  }

  const scanModes: string[] = [];

  for (const staged of args.files ?? []) {
    const documentId = randomUUID();
    const saved = await commitStagedUpload(staged, {
      ...args.paths,
      correspondenceId: correspondence.id,
      documentId,
    });
    args.written.push(saved);

    if (saved.scanMode) {
      scanModes.push(`${saved.originalName}: ${saved.scanMode}`);
    }

    await tx.document.create({
      data: {
        id: documentId,
        correspondenceId: correspondence.id,
        documentTypeId: letter.letterTypeId,
        storagePath: saved.storagePath,
        storageProvider: saved.storageProvider,
        storageKey: saved.storageKey,
        originalName: saved.originalName,
        sizeBytes: saved.sizeBytes,
        mimeType: saved.mimeType,
        sha256: saved.sha256,
        scanStatus: saved.scanStatus ?? "PENDING",
        uploadedBy: args.userId,
      },
    });
  }

  const futureDateWarnings = args.futureDateWarnings ?? [];
  await logAudit(tx, {
    userId: args.userId,
    action: "correspondence.create",
    entityType: "Correspondence",
    entityId: correspondence.id,
    meta: {
      matterId: args.matterId,
      ...(scanModes.length > 0 ? { scanModes } : {}),
      ...(futureDateWarnings.length > 0 ? { futureDateWarnings } : {}),
    },
  });

  return correspondence.id;
}

/** Points the matter at its most recent letter by letter date. */
export async function refreshLatestLetter(
  tx: Tx,
  matterId: string,
  userId: string,
): Promise<void> {
  const latest = await tx.correspondence.findFirstOrThrow({
    where: { matterId },
    orderBy: [{ letterDate: "desc" }, { createdAt: "desc" }],
    select: { id: true },
  });

  await tx.matter.update({
    where: { id: matterId },
    data: {
      latestCorrespondenceId: latest.id,
      updatedBy: userId,
      version: { increment: 1 },
    },
  });
}

export async function discardWrittenUploads(
  written: readonly SavedUpload[],
): Promise<void> {
  await Promise.all(
    written.map((saved) => discardStoredUpload(saved).catch(() => undefined)),
  );
}

/** Maps known user-caused Prisma failures to a 4xx status. */
export function classifyDbErrorStatus(error: unknown): 400 | 409 | 500 {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002") return 409;
    if (error.code === "P2003" || error.code === "P2023") return 400;
  }
  return 500;
}

/** Sanitized database-error text; the raw error is logged, never returned. */
export function describeDbError(error: unknown): string {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2003") {
      return "One of the selected options no longer exists. Reload the page and try again.";
    }
    if (error.code === "P2023") {
      return "One of the selected values is invalid. Reload the page and try again.";
    }
  }
  console.error(error);
  return "The record could not be saved. Please try again.";
}
