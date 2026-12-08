import { Suspense } from "react";
import { permanentRedirect } from "next/navigation";
import { PageLoading } from "@/components/page-header";
import { registerRedirectHref, type SearchParams } from "@/lib/matters";

/**
 * Correspondence is no longer a top-level product area. Old bookmarks land on
 * the canonical register instead; no navigation entry points here.
 */
export default function CorrespondencePage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  return (
    <Suspense fallback={<PageLoading />}>
      <CorrespondenceRedirect searchParams={searchParams} />
    </Suspense>
  );
}

async function CorrespondenceRedirect({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  // permanentRedirect() is typed as `never`; returning it keeps this async
  // component's type compatible with React's expected Promise<ReactNode>.
  return permanentRedirect(registerRedirectHref(await searchParams));
}
