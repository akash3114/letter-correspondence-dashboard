import { Suspense } from "react";
import { NewMatterForm } from "@/components/matters/new-matter-form";
import { PageHeader, PageLoading } from "@/components/page-header";
import { getMatterFormOptions } from "@/lib/matters";

export default function NewClaimPage() {
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader
        description="Record a new claim or notice together with the letter that started it. You can add more letters now, or later from the claim page."
        eyebrow="Claims"
        title="New claim"
      />
      <Suspense fallback={<PageLoading />}>
        <NewMatterFormLoader />
      </Suspense>
    </div>
  );
}

async function NewMatterFormLoader() {
  const options = await getMatterFormOptions();

  if (options.projects.length === 0 || options.letterTypes.length === 0) {
    return (
      <div className="rounded-2xl border border-amber-200 bg-amber-50 px-6 py-5 text-sm text-amber-900">
        Projects and letter types must be set up before claims can be created.
        Run <code className="font-mono">npm run dev:fixtures</code> locally, or
        add them under Master data.
      </div>
    );
  }

  return <NewMatterForm options={options} />;
}
