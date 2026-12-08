import { Suspense } from "react";
import { connection } from "next/server";
import { NewMatterForm } from "@/components/matters/new-matter-form";
import { PageHeader, PageLoading } from "@/components/page-header";
import { requireUser } from "@/lib/auth";
import { getMatterFormOptions } from "@/lib/matters";
import { getUploadPolicy } from "@/lib/uploads/policy";

export default function NewClaimPage() {
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader
        description="Record a new claim or notice together with the document that started it. You can add more documents now, or later from the claim page."
        eyebrow="Claims"
        title="New claim"
      />
      <Suspense fallback={<PageLoading />}>
        <NewClaimFields />
      </Suspense>
    </div>
  );
}

async function NewClaimFields() {
  await connection();
  const user = await requireUser();
  const [options, uploadPolicy] = await Promise.all([
    getMatterFormOptions(user),
    getUploadPolicy(),
  ]);
  return <NewMatterForm options={options} uploadPolicy={uploadPolicy} />;
}
