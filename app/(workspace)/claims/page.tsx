import { Suspense } from "react";
import { RegisterView } from "@/components/matters/register-view";
import { PageLoading } from "@/components/page-header";
import type { SearchParams } from "@/lib/matters";

export default function ClaimsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  return (
    <Suspense fallback={<PageLoading />}>
      <RegisterView
        basePath="/claims"
        description="Every claim, notice and proposal with its latest letter. The same full register is also available at /register."
        searchParams={searchParams}
      />
    </Suspense>
  );
}
