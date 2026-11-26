import "server-only";

import { scopeWhere } from "@/lib/authz";
import type { CurrentUser } from "@/lib/auth";

export type Option = { value: string; label: string };

export type MatterFormOptions = {
  projects: Option[];
  claimTypes: Option[];
  parties: Option[];
  letterTypes: Option[];
};

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

export async function getMatterFormOptions(): Promise<MatterFormOptions> {
  const { db } = await import("@/lib/db");
  const [projects, claimTypes, parties, letterTypes] = await Promise.all([
    db.project.findMany({
      where: { isActive: true, entity: { isActive: true } },
      orderBy: { code: "asc" },
      select: {
        id: true,
        code: true,
        name: true,
        entity: { select: { code: true } },
      },
    }),
    db.claimType.findMany({
      where: { isActive: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    db.party.findMany({
      where: { isActive: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    db.documentType.findMany({
      where: { isActive: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
  ]);

  return {
    projects: projects.map((project) => ({
      value: project.id,
      label: `${project.code} — ${project.name} (${project.entity.code})`,
    })),
    claimTypes: claimTypes.map(({ id, name }) => ({ value: id, label: name })),
    parties: parties.map(({ id, name }) => ({ value: id, label: name })),
    letterTypes: letterTypes.map(({ id, name }) => ({
      value: id,
      label: name,
    })),
  };
}

export async function listMatters(user: CurrentUser) {
  const { db } = await import("@/lib/db");
  return db.matter.findMany({
    where: scopeWhere(user, "view"),
    orderBy: { updatedAt: "desc" },
    take: 200,
    select: {
      id: true,
      number: true,
      subject: true,
      currentClaimedAmount: true,
      project: { select: { code: true } },
      claimType: { select: { name: true } },
      status: { select: { name: true, category: true } },
      latestCorrespondence: {
        select: { referenceNo: true, letterDate: true },
      },
      _count: { select: { correspondence: true } },
    },
  });
}

export async function getMatterDetail(user: CurrentUser, matterId: string) {
  if (!isUuid(matterId)) {
    return null;
  }

  const { db } = await import("@/lib/db");
  return db.matter.findFirst({
    where: { AND: [{ id: matterId }, scopeWhere(user, "view")] },
    select: {
      id: true,
      number: true,
      subject: true,
      description: true,
      remarks: true,
      initialClaimedAmount: true,
      currentClaimedAmount: true,
      approvedAmount: true,
      ageingStartDate: true,
      createdAt: true,
      project: { select: { code: true, name: true } },
      entity: { select: { code: true, name: true } },
      claimType: { select: { name: true } },
      status: { select: { name: true, category: true } },
      raisedBy: { select: { name: true } },
      raisedAgainst: { select: { name: true } },
      latestCorrespondenceId: true,
      correspondence: {
        orderBy: [{ letterDate: "desc" }, { createdAt: "desc" }],
        select: {
          id: true,
          direction: true,
          referenceNo: true,
          letterDate: true,
          receivedSentDate: true,
          subject: true,
          summary: true,
          statedAmount: true,
          fromParty: { select: { name: true } },
          toParty: { select: { name: true } },
          references: {
            select: {
              referencedCorrespondence: {
                select: { id: true, referenceNo: true },
              },
            },
          },
          documents: {
            orderBy: { uploadedAt: "asc" },
            select: {
              id: true,
              originalName: true,
              sizeBytes: true,
              scanStatus: true,
              documentType: { select: { name: true } },
            },
          },
        },
      },
    },
  });
}

export type MatterDetail = NonNullable<
  Awaited<ReturnType<typeof getMatterDetail>>
>;
