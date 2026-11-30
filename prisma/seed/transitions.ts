import type { Action, RoleKey } from "../../generated/prisma/client";

type Transition = {
  from: string;
  to: string;
  actionKey: Action;
  label: string;
  roles: RoleKey[];
  requiresRemarks?: boolean;
  requiresClosureDocument?: boolean;
  requiresSupportingDocument?: boolean;
};

const managers: RoleKey[] = ["SUPER_ADMIN", "PROJECT_MANAGER"];
const reviewers: RoleKey[] = ["SUPER_ADMIN", "HO_USER"];
const allRoles: RoleKey[] = ["SUPER_ADMIN", "HO_USER", "PROJECT_MANAGER"];

export const TRANSITIONS: Transition[] = [
  {
    from: "Draft",
    to: "Active/Open",
    actionKey: "edit",
    label: "Activate",
    roles: allRoles,
  },
  {
    from: "Awaiting Response",
    to: "Active/Open",
    actionKey: "edit",
    label: "Continue action",
    roles: allRoles,
  },
  {
    from: "Active/Open",
    to: "Completion Submitted",
    actionKey: "submit",
    label: "Submit completion",
    roles: managers,
    requiresRemarks: true,
    requiresSupportingDocument: true,
  },
  {
    from: "Completion Submitted",
    to: "Under Review",
    actionKey: "verify",
    label: "Start review",
    roles: reviewers,
  },
  {
    from: "Under Review",
    to: "Clarification Required",
    actionKey: "verify",
    label: "Return for clarification",
    roles: reviewers,
    requiresRemarks: true,
  },
  {
    from: "Clarification Required",
    to: "Completion Submitted",
    actionKey: "submit",
    label: "Resubmit",
    roles: managers,
    requiresRemarks: true,
    requiresSupportingDocument: true,
  },
  {
    from: "Under Review",
    to: "Verified and Closed",
    actionKey: "close",
    label: "Verify and close",
    roles: reviewers,
    requiresRemarks: true,
    requiresClosureDocument: true,
  },
  ...[
    "Verified and Closed",
    "Settled/Closed",
    "Rejected/Closed",
    "Withdrawn/Closed",
  ].flatMap((from): Transition[] => [
    {
      from,
      to: "Reopen Requested",
      actionKey: "reopen_request",
      label: "Request reopen",
      roles: managers,
      requiresRemarks: true,
    },
    {
      from,
      to: "Reopened",
      actionKey: "reopen",
      label: "Reopen",
      roles: reviewers,
      requiresRemarks: true,
    },
  ]),
  {
    from: "Reopen Requested",
    to: "Reopened",
    actionKey: "reopen",
    label: "Reopen",
    roles: reviewers,
    requiresRemarks: true,
  },
  {
    from: "Reopened",
    to: "Active/Open",
    actionKey: "edit",
    label: "Continue action",
    roles: allRoles,
  },
];
