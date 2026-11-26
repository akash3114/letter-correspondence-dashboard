import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PageHeader, PageLoading } from "@/components/page-header";
import { requireUser } from "@/lib/auth";
import { getMatterDetail } from "@/lib/matters";

export default function AddLetterPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <Suspense fallback={<PageLoading />}>
      <AddLetterView params={params} />
    </Suspense>
  );
}

async function AddLetterView({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  const matter = await getMatterDetail(user, id);

  if (!matter) {
    notFound();
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader
        description={matter.subject}
        eyebrow={matter.number}
        title="Add letter"
      />
      <div
        role="status"
        className="rounded-xl border border-amber-200 bg-amber-50 px-6 py-5 text-sm text-amber-900"
      >
        Adding letters is temporarily unavailable because attachments require
        malware scanning, which is not yet connected.
      </div>
    </div>
  );
}
