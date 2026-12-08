"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { Prisma, type Action } from "@/generated/prisma/client";
import { reviseAmount, type AmountField } from "@/lib/amount-revisions";
import { logAudit } from "@/lib/audit";
import { requireUser } from "@/lib/auth";
import type { FutureDateWarning } from "@/lib/claims/upload";
import {
  ACTIONS,
  can,
  canAny,
  projectScopeWhere,
  scopeWhere,
} from "@/lib/authz";
import {
  formatMatterNumber,
  matterNumberPrefix,
  nextMatterSequence,
} from "@/lib/matter-number";
import { resolveMatterAssignments } from "@/lib/matter-assignments";
import {
  CLOSED_MATTER_MESSAGE,
  getEditableMatterState,
  isUuid,
} from "@/lib/matters";
import { discardStoredUpload, saveUpload } from "@/lib/storage";
import type { SavedUpload } from "@/lib/uploads/staging";
import { getUploadPolicy, type UploadPolicy } from "@/lib/uploads/policy";
import { correspondenceSchema } from "@/lib/validation/correspondence";
import {
  currentBusinessDate,
  evaluateFutureDate,
} from "@/lib/validation/dates";
import { validateUploadFiles } from "@/lib/validation/files";
import { matterCreateSchema } from "@/lib/validation/matter";
import { toUtcDate } from "@/lib/validation/shared";

export type FormState = {
  message?: string;
  fieldErrors?: Record<string, string>;
  values?: Record<string, string | string[]>;
};

export type AmountFormState = { message?: string; saved?: boolean };

type Tx = Prisma.TransactionClient;

const MATTER_FIELDS = [
  "projectId",
  "claimTypeId",
  "subject",
  "description",
  "remarks",
  "priority",
  "raisedById",
  "raisedAgainstId",
  "ownerUserId",
  "hoHandlerUserId",
  "dueDate",
  "claimedAmountCrore",
  "approvedAmountCrore",
  "receivedAmountCrore",
  // Legacy alias accepted for older saved form state and direct posts.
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

/**
 * Applies the future-date policy to the two letter dates. Matter due dates are
 * scheduling data and deliberately never pass through this evaluator.
 */
function futureDateIssues(
  letter: { letterDate: string; receivedSentDate: string },
  prefix: string,
  policy: UploadPolicy,
  today: string,
): { fieldErrors: Record<string, string>; warnings: FutureDateWarning[] } {
  const fieldErrors: Record<string, string> = {};
  const warnings: FutureDateWarning[] = [];

  for (const field of ["letterDate", "receivedSentDate"] as const) {
    const value = letter[field];
    const state = evaluateFutureDate(
      value,
      today,
      policy.futureDatePolicy,
    ).state;
    if (state === "block") {
      fieldErrors[`${prefix}${field}`] =
        field === "letterDate"
          ? "The document date cannot be in the future."
          : "The received/sent date cannot be in the future.";
    } else if (state === "warn") {
      warnings.push({ field: `${prefix}${field}`, value });
    }
  }

  return { fieldErrors, warnings };
}

type StoragePathMeta = {
  entityCode: string;
  projectCode: string;
  matterNumber: string;
  matterId: string;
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
    policy: UploadPolicy;
    written: SavedUpload[];
    scanModes?: string[];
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
    const saved = await saveUpload(
      file,
      {
        ...args.paths,
        correspondenceId: correspondence.id,
        documentId,
      },
      args.policy,
    );
    args.written.push(saved);
    // The storage contract adds `scanStatus` once scanning is wired up; until
    // then a newly written document is PENDING and cannot be downloaded.
    const scanStatus =
      (
        saved as typeof saved & {
          scanStatus?: "PENDING" | "CLEAN" | "INFECTED" | "FAILED";
        }
      ).scanStatus ?? "PENDING";
    const scanMode = (saved as typeof saved & { scanMode?: string }).scanMode;
    if (scanMode) args.scanModes?.push(`${saved.originalName}: ${scanMode}`);
    await tx.document.create({
      data: {
        id: documentId,
        correspondenceId: correspondence.id,
        // Letter type lives on the document until Correspondence.letterTypeId exists.
        documentTypeId: letter.letterTypeId,
        storagePath: saved.storagePath,
        storageProvider: saved.storageProvider,
        storageKey: saved.storageKey,
        originalName: saved.originalName,
        sizeBytes: saved.sizeBytes,
        mimeType: saved.mimeType,
        sha256: saved.sha256,
        scanStatus,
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

async function discardAll(paths: readonly SavedUpload[]) {
  await Promise.all(
    paths.map((saved) => discardStoredUpload(saved).catch(() => {})),
  );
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

/**
 * Compatibility entry point for callers that still submit a small form to the
 * Server Action. The create/add-letter UI now posts to the streaming
 * `/api/uploads` routes, so this action stays inside the framework's non-file
 * body limit and is not a path for large uploads.
 */
export async function createClaimWithLetters(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireUser();
  if (!(await canAny(user, "create"))) {
    return { message: "You do not have permission to create claims." };
  }
  const { db } = await import("@/lib/db");

  const matterRaw: Record<string, string> = Object.fromEntries(
    MATTER_FIELDS.map((field) => [field, readText(formData, field)]),
  );
  // The UI posts `claimedAmountCrore`; older forms posted the initial field.
  matterRaw.claimedAmountCrore =
    matterRaw.claimedAmountCrore || matterRaw.initialClaimedAmountCrore;
  const matter = matterCreateSchema.safeParse(matterRaw);
  const letterCount = readLetterCount(formData);
  const letters = Array.from({ length: letterCount }, (_, index) =>
    readLetter(formData, letterPrefix(index)),
  );
  const filesByLetter = Array.from({ length: letterCount }, (_, index) =>
    readFiles(formData, `files.${index}`),
  );
  const uploadPolicy = await getUploadPolicy();
  const today = currentBusinessDate(new Date());
  const futureDateWarnings = new Map<number, FutureDateWarning[]>();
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
      const future = futureDateIssues(
        letter.parsed.data,
        letterPrefix(index),
        uploadPolicy,
        today,
      );
      Object.assign(fieldErrors, future.fieldErrors);
      if (future.warnings.length > 0) {
        futureDateWarnings.set(index, future.warnings);
      }
    } else {
      Object.assign(
        fieldErrors,
        letterErrors(letter.parsed.error.issues, letterPrefix(index)),
      );
    }

    const fileError = validateUploadFiles(filesByLetter[index], uploadPolicy);
    if (fileError) {
      fieldErrors[`files.${index}`] = fileError;
    }
  });

  if (
    !matter.success ||
    parsedLetters.length !== letterCount ||
    Object.keys(fieldErrors).length > 0
  ) {
    return invalid(values, fieldErrors);
  }

  const [project, initialStatus, letterTypes] = await Promise.all([
    isUuid(matter.data.projectId)
      ? db.project.findFirst({
          where: {
            AND: [
              { id: matter.data.projectId, isActive: true },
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
  if (
    !(await can(user, "create", {
      entityId: project.entityId,
      projectId: project.id,
      claimTypeId: matter.data.claimTypeId,
    }))
  ) {
    return invalid(values, {
      projectId: "You do not have permission to create claims in this project.",
    });
  }
  const assignments = await resolveMatterAssignments(
    {
      priority: matter.data.priority,
      ownerUserId: matter.data.ownerUserId,
      hoHandlerUserId: matter.data.hoHandlerUserId,
      dueDate: matter.data.dueDate,
    },
    {
      entityId: project.entityId,
      projectId: project.id,
      claimTypeId: matter.data.claimTypeId,
    },
  );
  if (!assignments.ok) {
    return invalid(values, assignments.fieldErrors);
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
        "Select a document type.";
    }
  });

  if (Object.keys(letterTypeErrors).length > 0) {
    return invalid(values, letterTypeErrors);
  }

  const claimedAmount =
    matter.data.claimedAmountCrore ?? matter.data.initialClaimedAmountCrore!;
  const approvedAmount = matter.data.approvedAmountCrore ?? BigInt(0);
  const receivedAmount = matter.data.receivedAmountCrore ?? BigInt(0);

  const year = new Date().getFullYear();
  const prefix = matterNumberPrefix(project.code, year);
  const ageingStartDate = toUtcDate(
    [...parsedLetters].map((letter) => letter.letterDate).sort()[0],
  );
  let matterId: string | undefined;

  // Retry when two people create a claim for the same project at the same moment.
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
              claimTypeId: matter.data.claimTypeId,
              subject: matter.data.subject,
              description: matter.data.description,
              remarks: matter.data.remarks,
              priority: assignments.priority,
              raisedById: matter.data.raisedById,
              raisedAgainstId: matter.data.raisedAgainstId,
              ownerUserId: assignments.ownerUserId,
              hoHandlerUserId: assignments.hoHandlerUserId,
              dueDate: assignments.dueDate,
              statusId: initialStatus.id,
              ageingStartDate,
              initialClaimedAmount: claimedAmount,
              currentClaimedAmount: claimedAmount,
              approvedAmount: approvedAmount,
              settledAmount: receivedAmount,
              createdBy: user.id,
              updatedBy: user.id,
            },
            select: { id: true },
          });

          for (let index = 0; index < parsedLetters.length; index += 1) {
            const scanModes: string[] = [];
            const correspondenceId = await insertLetter(tx, {
              matterId: created.id,
              userId: user.id,
              letter: parsedLetters[index],
              files: filesByLetter[index],
              paths: {
                entityCode: project.entity.code,
                projectCode: project.code,
                matterNumber: number,
                matterId: created.id,
              },
              policy: uploadPolicy,
              written,
              scanModes,
            });

            const warnings = futureDateWarnings.get(index) ?? [];
            await logAudit(tx, {
              userId: user.id,
              action: "correspondence.create",
              entityType: "Correspondence",
              entityId: correspondenceId,
              meta: {
                matterId: created.id,
                ...(scanModes.length > 0 ? { scanModes } : {}),
                ...(warnings.length > 0
                  ? { futureDateWarnings: warnings }
                  : {}),
              },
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

/** Compatibility entry point; the add-document UI uses the streaming route. */
export async function addLetterToMatter(
  matterId: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireUser();
  if (!isUuid(matterId)) {
    return { message: "This claim does not exist." };
  }

  // Closed matters are read-only; workflow transitions are exempt and are
  // handled by the workflow action module.
  const editable = await getEditableMatterState(user, matterId);
  if (!editable) {
    return { message: "This claim does not exist." };
  }
  if (editable.status.category === "CLOSED" || editable.closedAt) {
    return { message: CLOSED_MATTER_MESSAGE };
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
    return { message: "This claim does not exist." };
  }
  if (
    !(await can(user, "create", {
      entityId: matter.entityId,
      projectId: matter.projectId,
      claimTypeId: matter.claimTypeId,
    }))
  ) {
    return { message: "You do not have permission to add documents here." };
  }

  const { parsed: letter, values } = readLetter(formData);
  const files = readFiles(formData);
  const uploadPolicy = await getUploadPolicy();
  const fileError = validateUploadFiles(files, uploadPolicy);
  const future = letter.success
    ? futureDateIssues(
        letter.data,
        "",
        uploadPolicy,
        currentBusinessDate(new Date()),
      )
    : { fieldErrors: {}, warnings: [] };

  if (
    !letter.success ||
    fileError ||
    Object.keys(future.fieldErrors).length > 0
  ) {
    return invalid(values, {
      ...(letter.success ? {} : letterErrors(letter.error.issues)),
      ...(fileError ? { files: fileError } : {}),
      ...future.fieldErrors,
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

  const written: SavedUpload[] = [];
  try {
    await db.$transaction(
      async (tx) => {
        const scanModes: string[] = [];
        const correspondenceId = await insertLetter(tx, {
          matterId: matter.id,
          userId: user.id,
          letter: letter.data,
          files,
          paths: {
            entityCode: matter.entity.code,
            projectCode: matter.project.code,
            matterNumber: matter.number,
            matterId: matter.id,
          },
          policy: uploadPolicy,
          written,
          scanModes,
        });
        await refreshLatestLetter(tx, matter.id, user.id);
        await logAudit(tx, {
          userId: user.id,
          action: "correspondence.create",
          entityType: "Correspondence",
          entityId: correspondenceId,
          meta: {
            matterId: matter.id,
            ...(scanModes.length > 0 ? { scanModes } : {}),
            ...(future.warnings.length > 0
              ? { futureDateWarnings: future.warnings }
              : {}),
          },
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

export async function reviseMatterAmount(
  _previous: AmountFormState,
  formData: FormData,
): Promise<AmountFormState> {
  const user = await requireUser();
  const matterId = readText(formData, "matterId");
  const result = await reviseAmount(user, matterId, {
    field: readText(formData, "field"),
    valueCrore: readText(formData, "valueCrore"),
    reason: readText(formData, "reason"),
  });

  if (!result.ok) {
    return { message: result.message };
  }

  revalidatePath(`/claims/${matterId}`);
  revalidatePath("/claims");
  revalidatePath("/register");
  return { saved: true };
}

/** Server-action signature used by the amount-edit dialog. */
export async function updateMatterAmounts(
  matterId: string,
  _previous: AmountFormState,
  formData: FormData,
): Promise<AmountFormState> {
  const user = await requireUser();
  if (!isUuid(matterId)) {
    return { message: "This claim does not exist." };
  }

  const result = await reviseAmount(user, matterId, {
    field: readText(formData, "field") as AmountField,
    valueCrore: readText(formData, "valueCrore"),
    reason: readText(formData, "reason"),
  });
  if (!result.ok) {
    return { message: result.message };
  }

  revalidatePath(`/claims/${matterId}`);
  revalidatePath("/claims");
  return { saved: true };
}

export type WorkflowFormState = { message?: string };

/**
 * Server-action signature used by transition dialogs. The workflow engine owns
 * the transaction, permission checks and audit event; this entry point re-reads
 * the matter under the caller's scope and validates any closure document first.
 */
export async function executeWorkflowAction(
  matterId: string,
  actionKey: string,
  _previous: WorkflowFormState,
  formData: FormData,
): Promise<WorkflowFormState> {
  const user = await requireUser();
  if (
    !isUuid(matterId) ||
    !(ACTIONS as readonly string[]).includes(actionKey)
  ) {
    return { message: "Unknown workflow action." };
  }

  const { db } = await import("@/lib/db");
  const matter = await db.matter.findFirst({
    where: { AND: [{ id: matterId }, scopeWhere(user, "view")] },
    select: { id: true },
  });
  if (!matter) {
    return { message: "This claim does not exist." };
  }

  const documentId = readText(formData, "documentId").trim();
  if (documentId) {
    const document = await db.document.findFirst({
      where: {
        id: documentId,
        correspondence: { matterId, matter: scopeWhere(user, "view") },
      },
      select: { id: true },
    });
    if (!document) {
      return {
        message: "The selected document does not belong to this claim.",
      };
    }
  }

  const taskId = readText(formData, "taskId").trim();
  const stageId = readText(formData, "stageId").trim();
  const { executeTransition } = await import("@/lib/workflow");
  const result = await executeTransition(user, matterId, actionKey as Action, {
    remarks: readText(formData, "remarks").trim(),
    ...(documentId ? { documentId } : {}),
    ...(taskId ? { taskId } : {}),
    ...(stageId ? { stageId } : {}),
  });
  if (!result.ok) {
    return { message: result.message };
  }

  revalidatePath(`/claims/${matterId}`);
  revalidatePath("/claims");
  return {};
}
