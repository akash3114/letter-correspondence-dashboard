import { Suspense } from "react";
import { permanentRedirect } from "next/navigation";
import { PageLoading } from "@/components/page-header";
import { registerRedirectHref, type SearchParams } from "@/lib/matters";

/** /claims is legacy; /register is the single canonical register destination. */
export default function ClaimsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  return (
    <Suspense fallback={<PageLoading />}>
      <ClaimsRedirect searchParams={searchParams} />
    </Suspense>
  );
}

async function ClaimsRedirect({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  // permanentRedirect() is typed as `never`; returning it keeps this async
  // component's type compatible with React's expected Promise<ReactNode>.
  return permanentRedirect(registerRedirectHref(await searchParams));
}
