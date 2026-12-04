import type { PartyKind } from "../../generated/prisma/client";

export const PARTIES = [
  { name: "NWPPL", kind: "SPV" },
  { name: "NEPPL", kind: "SPV" },
  { name: "NSPPL", kind: "SPV" },
  { name: "NHIT", kind: "OTHER" },
  { name: "NHIIMPL", kind: "OTHER" },
  { name: "NHAI", kind: "NHAI" },
  { name: "NHAI RO", kind: "NHAI" },
  { name: "Independent Engineer (IE)", kind: "OTHER" },
  { name: "GMC", kind: "OTHER" },
  { name: "Contractors", kind: "CONTRACTOR" },
] as const satisfies readonly { name: string; kind: PartyKind }[];

export const CLAIM_TYPES = [
  { code: "COS", name: "Change of Scope" },
  { code: "COURT_ORDER", name: "Court Order" },
  { code: "RISK_AND_CAUSE", name: "Risk and Cause" },
  { code: "PENALTY_DAMAGES", name: "Penalty/Damages" },
  { code: "TOLL_REVENUE", name: "Toll Revenue" },
  { code: "GST", name: "GST" },
  { code: "INCOME_TAX", name: "Income Tax" },
  { code: "PROFESSIONAL_TAX", name: "Professional Tax" },
  { code: "VENDOR_CLAIM", name: "Vendor Claim" },
] as const;

export const DOCUMENT_TYPES = [
  "Initial Letter",
  "Response",
  "Follow-up",
  "Reminder",
  "Supporting Evidence",
  "Approval",
  "Rejection",
  "Court Order",
  "Email/Email PDF",
  "Closure Document",
  "Other",
] as const;

export const STATUSES = [
  { name: "Draft", category: "OPEN", isInitial: true },
  { name: "Active/Open", category: "OPEN", isInitial: false },
  { name: "Awaiting Response", category: "OPEN", isInitial: false },
  { name: "Under Review", category: "OPEN", isInitial: false },
  { name: "Clarification Required", category: "OPEN", isInitial: false },
  { name: "Completion Submitted", category: "OPEN", isInitial: false },
  // A PM's request does not reopen the matter: it stays CLOSED until an
  // authorized HO `reopen` transition clears closure and restarts ageing.
  { name: "Reopen Requested", category: "CLOSED", isInitial: false },
  { name: "Reopened", category: "OPEN", isInitial: false },
  { name: "Verified and Closed", category: "CLOSED", isInitial: false },
  { name: "Settled/Closed", category: "CLOSED", isInitial: false },
  { name: "Rejected/Closed", category: "CLOSED", isInitial: false },
  { name: "Withdrawn/Closed", category: "CLOSED", isInitial: false },
] as const;

export const AGEING_BUCKETS = [
  {
    id: "968114a5-2269-5725-81ef-10bd016340be",
    label: "0-7",
    minDays: 0,
    maxDays: 7,
  },
  {
    id: "5056fdc1-e942-58b0-b83a-f00434a199cc",
    label: "8-15",
    minDays: 8,
    maxDays: 15,
  },
  {
    id: "dc64442f-04a5-5bdc-8fab-1f47429afbc1",
    label: "16-30",
    minDays: 16,
    maxDays: 30,
  },
  {
    id: "914a4379-7c1e-51bb-bd5c-e107ba10a503",
    label: "31-60",
    minDays: 31,
    maxDays: 60,
  },
  {
    id: "0790921c-8467-5ccf-87d9-7b44d823a7f0",
    label: "61-90",
    minDays: 61,
    maxDays: 90,
  },
  {
    id: "f8f804d9-de34-5327-b611-aa683e64b11c",
    label: "over 90",
    minDays: 91,
    maxDays: null,
  },
] as const;
