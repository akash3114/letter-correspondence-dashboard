import { Suspense } from "react";
import { notFound } from "next/navigation";
import { SectionPlaceholder } from "@/components/section-placeholder";

const sections = {
  correspondence: {
    title: "Correspondence",
    description:
      "Keep incoming and outgoing letters connected to the claims they relate to.",
    nextSteps: [
      "Record references, dates, parties, subjects, and stated amounts.",
      "Link a letter to earlier correspondence on the same claim.",
      "Keep attachments and correspondence history together.",
    ],
  },
  register: {
    title: "Claims register",
    description:
      "Review claims across the portfolio with scoped filters, sortable columns, and export.",
    nextSteps: [
      "Filter and search within the records available to your account.",
      "Choose register columns and save useful views.",
      "Export the current filtered register to Excel.",
    ],
  },
  "admin/users": {
    title: "Users & access",
    description:
      "Manage user accounts and decide which areas, records, and actions each person can access.",
    nextSteps: [
      "Create and manage accounts from the Super Admin workspace.",
      "Assign role permissions and project or claim-type scope.",
      "Preview effective access before handing the app to a user.",
    ],
  },
  "admin/masters": {
    title: "Master data",
    description:
      "Maintain the reference data used consistently across claim and correspondence forms.",
    nextSteps: [
      "Manage entities, projects, parties, and claim types.",
      "Configure document types, statuses, and ageing buckets.",
      "Keep inactive values visible in historical records.",
    ],
  },
  "admin/audit": {
    title: "Audit log",
    description:
      "Review a traceable history of important account, configuration, and business changes.",
    nextSteps: [
      "Review who performed an action and when it happened.",
      "Inspect relevant before-and-after values.",
      "Keep audit history append-only.",
    ],
  },
  "admin/settings": {
    title: "System settings",
    description:
      "Configure operational rules for sessions, uploads, dates, and the document store.",
    nextSteps: [
      "Set upload limits and allowed document types.",
      "Configure session timeout and account lockout policies.",
      "Review document-store and malware-scanning availability.",
    ],
  },
} as const;

export default function WorkspaceSectionPage({
  params,
}: {
  params: Promise<{ section: string[] }>;
}) {
  return (
    <Suspense fallback={<SectionLoading />}>
      <WorkspaceSection params={params} />
    </Suspense>
  );
}

async function WorkspaceSection({
  params,
}: {
  params: Promise<{ section: string[] }>;
}) {
  const { section } = await params;
  const page = sections[section.join("/") as keyof typeof sections];

  if (!page) {
    notFound();
  }

  return (
    <SectionPlaceholder
      description={page.description}
      nextSteps={page.nextSteps}
      title={page.title}
    />
  );
}

function SectionLoading() {
  return (
    <div aria-busy="true" className="mx-auto max-w-4xl">
      <div className="h-4 w-24 animate-pulse rounded bg-slate-200" />
      <div className="mt-4 h-9 w-64 animate-pulse rounded bg-slate-200" />
      <div className="mt-3 h-5 max-w-2xl animate-pulse rounded bg-slate-100" />
      <div className="mt-8 h-64 animate-pulse rounded-2xl border border-slate-200 bg-white" />
    </div>
  );
}
