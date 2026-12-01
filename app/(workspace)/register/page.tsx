import { Suspense } from "react";
import { RegisterView } from "@/components/matters/register-view";
import { PageLoading } from "@/components/page-header";
import type { SearchParams } from "@/lib/matters";

export default function RegisterPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  return (
    <Suspense fallback={<PageLoading />}>
      <RegisterView
        basePath="/register"
        description="The canonical claims register: filter, sort, choose columns and export the current view. Access is limited to claims in your scope."
        searchParams={searchParams}
      />
    </Suspense>
  );
}
