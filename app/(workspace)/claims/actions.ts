"use server";

import { randomUUID } from "node:crypto";
import { redirect } from "next/navigation";
import { Prisma } from "@/generated/prisma/client";
import { logAudit } from "@/lib/audit";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/authz";
import {
  formatMatterNumber,
  matterNumberPrefix,
  nextMatterSequence,
} from "@/lib/matter-number";
import { isUuid } from "@/lib/matters";
import {
  discardUpload,
  isUploadScanningAvailable,
  saveUpload,
} from "@/lib/storage";
import { correspondenceSchema } from "@/lib/validation/correspondence";
import { validateUploadFiles } from "@/lib/validation/files";
import { matterCreateSchema } from "@/lib/validation/matter";
import { toUtcDate } from "@/lib/validation/shared";

export type FormState = {
  message?: string;
  fieldErrors?: Record<string, string>;
  values?: Record<string, string | string[]>;
};

type Tx = Prisma.TransactionClient;

const MATTER_FIELDS = [
  "projectId",
  "claimTypeId",
  "subject",
  "description",
  "remarks",
  "raisedById",
  "raisedAgainstId",
  "initialClaimedAmountCrore",
] as const;

// Form field name → correspondenceSchema key. Letter fields that clash with matter
// fields are renamed so both can share one form.
const LETTER_FIELDS = {
  direction: "direction",
  letterTypeId: "letterTypeId",
  referenceNo: "referenceNo",
  letterDate: "letterDate",
  receivedSentDate: "receivedSentDate",
  fromPartyId: "fromPartyId",
  toPartyId: "toPartyId",
  letterSubject: "subject",
  summary: "summary",
  letterRemarks: "remarks",
  statedAmountCrore: "statedAmountCrore",
} as const;

type Issue = { path: PropertyKey[]; message: string };

function readText(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}

const MAX_LETTERS_PER_CREATE = 10;

function letterPrefix(index: number): string {
  return `letters.${index}.`;
}

function readFiles(formData: FormData, name = "files"): File[] {
  // An empty file input still submits one 0-byte entry (named "" or "undefined"
  // depending on the encoder), so zero-byte entries are treated as "no file".
  return formData
    .getAll(name)
    .filter(
      (entry): entry is File => typeof entry !== "string" && entry.size > 0,
    );
}

function readLetter(formData: FormData, prefix = "") {
  const referencedCorrespondenceIds = formData
    .getAll(`${prefix}referencedCorrespondenceIds`)
    .filter((value): value is string => typeof value === "string");
  const raw: Record<string, unknown> = { referencedCorrespondenceIds };
  const values: Record<string, string | string[]> = {
    [`${prefix}referencedCorrespondenceIds`]: referencedCorrespondenceIds,
  };

  for (const [field, key] of Object.entries(LETTER_FIELDS)) {
    const value = readText(formData, `${prefix}${field}`);
    raw[key] = value;
    values[`${prefix}${field}`] = value;
  }

  return { parsed: correspondenceSchema.safeParse(raw), values };
}

function readLetterCount(formData: FormData): number {
  const count = Number(readText(formData, "letterCount"));

  if (!Number.isInteger(count) || count < 1) {
    return 1;
  }

  return Math.min(count, MAX_LETTERS_PER_CREATE);
}

function collectErrors(
  issues: readonly Issue[],
  mapKey: (key: string) => string = (key) => key,
): Record<string, string> {
  const errors: Record<string, string> = {};

  for (const issue of issues) {
    const field = mapKey(String(issue.path[0] ?? "form"));
    errors[field] ??= issue.message;
  }

  return errors;
}

function letterErrors(
  issues: readonly Issue[],
  prefix = "",
): Record<string, string> {
  const formFieldByKey: Record<string, string> = Object.fromEntries(
    Object.entries(LETTER_FIELDS).map(([field, key]) => [key, field]),
  );
  return collectErrors(
    issues,
    (key) => `${prefix}${formFieldByKey[key] ?? key}`,
  );
}

function invalid(
  values: FormState["values"],
  fieldErrors: Record<string, string>,
): FormState {
  return {
    message: "Please fix the highlighted fields and re-attach your files.",
    fieldErrors,
    values,
  };
}

type LetterInput = Extract<
  ReturnType<typeof correspondenceSchema.safeParse>,
  { success: true }
>["data"];

type StoragePathMeta = {
  entityCode: string;
  projectCode: string;
  matterNumber: string;
};

/** Writes the letter, its references and its files. Saved file paths are pushed to `written`. */
async function insertLetter(
  tx: Tx,
  args: {
    matterId: string;
    userId: string;
    letter: LetterInput;
    files: File[];
    paths: StoragePathMeta;
    written: string[];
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

  for (const file of args.files) {
    const documentId = randomUUID();
    const saved = await saveUpload(file, {
      ...args.paths,
      correspondenceId: correspondence.id,
      documentId,
    });
    args.written.push(saved.storagePath);
    await tx.document.create({
      data: {
        id: documentId,
        correspondenceId: correspondence.id,
        // Letter type lives on the document until Correspondence.letterTypeId exists.
        documentTypeId: letter.letterTypeId,
        storagePath: saved.storagePath,
        originalName: saved.originalName,
        sizeBytes: saved.sizeBytes,
        mimeType: saved.mimeType,
        sha256: saved.sha256,
        uploadedBy: args.userId,
      },
    });
  }

  return correspondence.id;
}

/** Points the matter at its most recent letter by letter date, so back-dated entries don't win. */
async function refreshLatestLetter(tx: Tx, matterId: string, userId: string) {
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

async function discardAll(paths: readonly string[]) {
  await Promise.all(paths.map((path) => discardUpload(path).catch(() => {})));
}

function describeDbError(error: unknown): string {
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2003"
  ) {
    return "One of the selected options no longer exists. Reload the page and try again.";
  }
  console.error(error);
  return "The record could not be saved. Please try again.";
}

export async function createClaimWithLetters(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireUser();
  if (!isUploadScanningAvailable()) {
    return {
      message: "Claims cannot be created until document scanning is available.",
    };
  }
  if (!(await can(user, "create"))) {
    return { message: "You do not have permission to create claims." };
  }
  const { db } = await import("@/lib/db");

  const matterRaw: Record<string, string> = Object.fromEntries(
    MATTER_FIELDS.map((field) => [field, readText(formData, field)]),
  );
  const matter = matterCreateSchema.safeParse(matterRaw);
  const letterCount = readLetterCount(formData);
  const letters = Array.from({ length: letterCount }, (_, index) =>
    readLetter(formData, letterPrefix(index)),
  );
  const filesByLetter = Array.from({ length: letterCount }, (_, index) =>
    readFiles(formData, `files.${index}`),
  );
  const values: Record<string, string | string[]> = {
    ...matterRaw,
    letterCount: String(letterCount),
  };
  const fieldErrors: Record<string, string> = {};
  const parsedLetters: LetterInput[] = [];

  if (!matter.success) {
    Object.assign(fieldErrors, collectErrors(matter.error.issues));
  }

  letters.forEach((letter, index) => {
    Object.assign(values, letter.values);

    if (letter.parsed.success) {
      parsedLetters.push(letter.parsed.data);
    } else {
      Object.assign(
        fieldErrors,
        letterErrors(letter.parsed.error.issues, letterPrefix(index)),
      );
    }

    const fileError = validateUploadFiles(filesByLetter[index]);
    if (fileError) {
      fieldErrors[`files.${index}`] = fileError;
    }
  });

  if (!matter.success || parsedLetters.length !== letterCount) {
    return invalid(values, fieldErrors);
  }

  const [project, initialStatus, letterTypes] = await Promise.all([
    isUuid(matter.data.projectId)
      ? db.project.findFirst({
          where: { id: matter.data.projectId, isActive: true },
          select: {
            id: true,
            code: true,
            entityId: true,
            entity: { select: { code: true } },
          },
        })
      : null,
    db.status.findFirst({
      where: { isInitial: true, category: "OPEN", isActive: true },
      orderBy: { sortOrder: "asc" },
      select: { id: true },
    }),
    db.documentType.findMany({
      where: {
        id: {
          in: parsedLetters.map((letter) => letter.letterTypeId).filter(isUuid),
        },
        isActive: true,
      },
      select: { id: true },
    }),
  ]);

  if (!project) {
    return invalid(values, { projectId: "Select an active project." });
  }
  if (!initialStatus) {
    return {
      message:
        "No initial Open status is configured. Ask an administrator to set up statuses.",
      values,
    };
  }

  const validLetterTypeIds = new Set(letterTypes.map((type) => type.id));
  const letterTypeErrors: Record<string, string> = {};

  parsedLetters.forEach((letter, index) => {
    if (!validLetterTypeIds.has(letter.letterTypeId)) {
      letterTypeErrors[`${letterPrefix(index)}letterTypeId`] =
        "Select a letter type.";
    }
  });

  if (Object.keys(letterTypeErrors).length > 0) {
    return invalid(values, letterTypeErrors);
  }

  const year = new Date().getFullYear();
  const prefix = matterNumberPrefix(project.code, year);
  const ageingStartDate = toUtcDate(
    [...parsedLetters].map((letter) => letter.letterDate).sort()[0],
  );
  let matterId: string | undefined;

  // Retry when two people create a claim for the same project at the same moment.
  for (let attempt = 0; attempt < 3 && !matterId; attempt += 1) {
    const written: string[] = [];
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
              claimTypeId: matter.data.claimTypeId,
              subject: matter.data.subject,
              description: matter.data.description,
              remarks: matter.data.remarks,
              raisedById: matter.data.raisedById,
              raisedAgainstId: matter.data.raisedAgainstId,
              statusId: initialStatus.id,
              ageingStartDate,
              initialClaimedAmount: matter.data.initialClaimedAmountCrore,
              currentClaimedAmount: matter.data.initialClaimedAmountCrore,
              createdBy: user.id,
              updatedBy: user.id,
            },
            select: { id: true },
          });

          for (let index = 0; index < parsedLetters.length; index += 1) {
            const correspondenceId = await insertLetter(tx, {
              matterId: created.id,
              userId: user.id,
              letter: parsedLetters[index],
              files: filesByLetter[index],
              paths: {
                entityCode: project.entity.code,
                projectCode: project.code,
                matterNumber: number,
              },
              written,
            });

            await logAudit(tx, {
              userId: user.id,
              action: "correspondence.create",
              entityType: "Correspondence",
              entityId: correspondenceId,
              meta: { matterId: created.id },
            });
          }

          await refreshLatestLetter(tx, created.id, user.id);
          await logAudit(tx, {
            userId: user.id,
            action: "matter.create",
            entityType: "Matter",
            entityId: created.id,
            after: { number, letters: parsedLetters.length },
          });

          return created.id;
        },
        { timeout: 60_000 },
      );
    } catch (error) {
      await discardAll(written);
      const isNumberClash =
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002";
      if (!isNumberClash || attempt === 2) {
        return { message: describeDbError(error), values };
      }
    }
  }

  redirect(`/claims/${matterId}`);
}

export async function addLetterToMatter(
  matterId: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireUser();
  if (!isUploadScanningAvailable()) {
    return {
      message: "Letters cannot be added until document scanning is available.",
    };
  }
  if (!isUuid(matterId)) {
    return { message: "This claim does not exist." };
  }

  const { db } = await import("@/lib/db");
  const matter = await db.matter.findUnique({
    where: { id: matterId },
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
    return { message: "This claim does not exist." };
  }
  if (
    !(await can(user, "create", {
      entityId: matter.entityId,
      projectId: matter.projectId,
      claimTypeId: matter.claimTypeId,
    }))
  ) {
    return { message: "You do not have permission to add letters here." };
  }

  const { parsed: letter, values } = readLetter(formData);
  const files = readFiles(formData);
  const fileError = validateUploadFiles(files);

  if (!letter.success || fileError) {
    return invalid(values, {
      ...(letter.success ? {} : letterErrors(letter.error.issues)),
      ...(fileError ? { files: fileError } : {}),
    });
  }

  const letterIds = new Set(matter.correspondence.map((row) => row.id));
  if (
    letter.data.referencedCorrespondenceIds.some((id) => !letterIds.has(id))
  ) {
    return invalid(values, {
      referencedCorrespondenceIds:
        "Only letters from this matter can be referenced.",
    });
  }

  const letterType = isUuid(letter.data.letterTypeId)
    ? await db.documentType.findFirst({
        where: { id: letter.data.letterTypeId, isActive: true },
        select: { id: true },
      })
    : null;
  if (!letterType) {
    return invalid(values, { letterTypeId: "Select a letter type." });
  }

  const written: string[] = [];
  try {
    await db.$transaction(
      async (tx) => {
        const correspondenceId = await insertLetter(tx, {
          matterId: matter.id,
          userId: user.id,
          letter: letter.data,
          files,
          paths: {
            entityCode: matter.entity.code,
            projectCode: matter.project.code,
            matterNumber: matter.number,
          },
          written,
        });
        await refreshLatestLetter(tx, matter.id, user.id);
        await logAudit(tx, {
          userId: user.id,
          action: "correspondence.create",
          entityType: "Correspondence",
          entityId: correspondenceId,
          meta: { matterId: matter.id },
        });
      },
      { timeout: 60_000 },
    );
  } catch (error) {
    await discardAll(written);
    return { message: describeDbError(error), values };
  }

  redirect(`/claims/${matter.id}`);
}
