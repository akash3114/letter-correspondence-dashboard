import { permanentRedirect } from "next/navigation";
import { Suspense } from "react";

type LegacyQuery = Record<string, string | string[] | undefined>;

// Old bookmarks to /matters still work after the rename to /claims. The query
// string is preserved so legacy deep links such as ?tab=documents keep working.
export default function LegacyMattersRedirect({
  params,
  searchParams,
}: {
  params: Promise<{ path?: string[] }>;
  searchParams: Promise<LegacyQuery>;
}) {
  return (
    <Suspense fallback={null}>
      <Redirect params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function Redirect({
  params,
  searchParams,
}: {
  params: Promise<{ path?: string[] }>;
  searchParams: Promise<LegacyQuery>;
}) {
  const { path = [] } = await params;
  const query = await searchParams;
  const target = `/claims${path.length > 0 ? `/${path.join("/")}` : ""}`;
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (key.startsWith("df_")) continue;
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item) search.append(key, item);
    }
  }
  const queryString = search.toString();
  return permanentRedirect(queryString ? `${target}?${queryString}` : target);
}
