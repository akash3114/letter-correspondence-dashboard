import { notFound } from "next/navigation";
import { Suspense } from "react";
import {
  AddLetterForm,
  type EarlierLetter,
} from "@/components/matters/add-letter-form";
import { PageHeader, PageLoading } from "@/components/page-header";
import { requireUser } from "@/lib/auth";
import {
  CLOSED_MATTER_MESSAGE,
  getMatterFormOptions,
  getMatterDetail,
  type MatterDetail,
  type Option,
} from "@/lib/matters";
import { getUploadPolicy } from "@/lib/uploads/policy";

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

  const closed =
    matter.status.category === "CLOSED" || Boolean(matter.closedAt);

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader
        description={matter.subject}
        eyebrow={matter.number}
        title="Add document"
      />
      {closed ? (
        <div
          className="rounded-xl border border-slate-200 bg-slate-50 px-6 py-5 text-sm text-slate-700"
          role="status"
        >
          {CLOSED_MATTER_MESSAGE}
        </div>
      ) : (
        <Suspense fallback={<PageLoading />}>
          <AddLetterFields matter={matter} />
        </Suspense>
      )}
    </div>
  );
}

async function AddLetterFields({ matter }: { matter: MatterDetail }) {
  const [options, uploadPolicy] = await Promise.all([
    getMatterFormOptions(),
    getUploadPolicy(),
  ]);

  const earlierLetters: EarlierLetter[] = matter.correspondence.map(
    (letter) => ({
      id: letter.id,
      referenceNo: letter.referenceNo,
      letterDate: letter.letterDate.toISOString().slice(0, 10),
      subject: letter.subject,
      letterType: letter.documents[0]?.documentType.name ?? "Document",
    }),
  );
  const parties: Option[] = options.parties;
  const letterTypes: Option[] = options.letterTypes;

  return (
    <AddLetterForm
      earlierLetters={earlierLetters}
      letterTypes={letterTypes}
      matterId={matter.id}
      parties={parties}
      uploadPolicy={uploadPolicy}
    />
  );
}
