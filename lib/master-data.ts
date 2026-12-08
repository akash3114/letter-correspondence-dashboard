import { z } from "zod";

export const masters = {
  entities: {
    title: "Entities",
    singular: "entity",
    description: "SPVs and other entities that own projects.",
    code: true,
  },
  projects: {
    title: "Projects",
    singular: "project",
    description: "Projects and their associated entities.",
    code: true,
  },
  parties: {
    title: "Parties",
    singular: "party",
    description: "Organizations appearing on claims and letters.",
    code: false,
  },
  "claim-types": {
    title: "Claim types",
    singular: "claim type",
    description: "Categories used to classify claims.",
    code: true,
  },
  "document-types": {
    title: "Document types",
    singular: "document type",
    description: "Types used when attaching documents.",
    code: false,
  },
} as const;

export type MasterKind = keyof typeof masters;

export function isMasterKind(value: string): value is MasterKind {
  return Object.hasOwn(masters, value);
}

const name = z.string().trim().min(1, "Enter a name.").max(200);
const code = z.string().trim().min(1, "Enter a code.").max(50);

export const masterSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("entities"), name, code, isActive: z.boolean() }),
  z.object({
    kind: z.literal("projects"),
    name,
    code,
    isActive: z.boolean(),
    entityId: z.uuid("Select an entity."),
    section: z.string().trim().max(200),
    state: z.string().trim().max(200),
    chainage: z.string().trim().max(200),
    nhNumber: z.string().trim().max(200),
    tollPlaza: z.string().trim().max(200),
    lengthKm: z.union([
      z.literal(""),
      z
        .string()
        .regex(
          /^\d{1,9}(\.\d{1,3})?$/,
          "Enter a non-negative length with up to 3 decimal places.",
        ),
    ]),
  }),
  z.object({
    kind: z.literal("parties"),
    name,
    isActive: z.boolean(),
    partyKind: z.enum(["SPV", "NHAI", "CONTRACTOR", "OTHER"]),
  }),
  z.object({
    kind: z.literal("claim-types"),
    name,
    code,
    isActive: z.boolean(),
  }),
  z.object({
    kind: z.literal("document-types"),
    name,
    isActive: z.boolean(),
    isClosureDocument: z.boolean(),
  }),
]);

export type MasterFormState = {
  message?: string;
  errors?: Record<string, string>;
  values?: Record<string, string>;
};

export type MasterRow = {
  id: string;
  name: string;
  isActive: boolean;
  code?: string;
  entityId?: string;
  entityName?: string;
  partyKind?: string;
  isClosureDocument?: boolean;
  section?: string;
  state?: string;
  chainage?: string;
  nhNumber?: string;
  tollPlaza?: string;
  lengthKm?: string;
};
