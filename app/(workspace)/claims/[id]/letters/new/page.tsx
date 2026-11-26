import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AddLetterForm } from "@/components/matters/add-letter-form";
import { PageHeader, PageLoading } from "@/components/page-header";
import { requireUser } from "@/lib/auth";
import { formatDate } from "@/lib/format";
import { getMatterDetail, getMatterFormOptions } from "@/lib/matters";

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
  const [matter, options] = await Promise.all([
    getMatterDetail(user, id),
    getMatterFormOptions(),
  ]);

  if (!matter) {
    notFound();
  }

  const earlierLetters = matter.correspondence.map((letter) => ({
    id: letter.id,
    referenceNo: letter.referenceNo,
    letterDate: formatDate(letter.letterDate),
    subject: letter.subject,
    letterType:
      [...new Set(letter.documents.map((d) => d.documentType.name))].join(
        ", ",
      ) || "Letter",
  }));

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader
        description={matter.subject}
        eyebrow={matter.number}
        title="Add letter"
      />
      <AddLetterForm
        earlierLetters={earlierLetters}
        letterTypes={options.letterTypes}
        matterId={matter.id}
        parties={options.parties}
      />
    </div>
  );
}
