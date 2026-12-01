import { Suspense } from "react";
import { connection } from "next/server";
import { NewMatterForm } from "@/components/matters/new-matter-form";
import { PageHeader, PageLoading } from "@/components/page-header";
import { requireUser } from "@/lib/auth";
import { getMatterFormOptions } from "@/lib/matters";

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
  const options = await getMatterFormOptions(user);
  return <NewMatterForm options={options} />;
}
