import { redirect } from "next/navigation";
import { Suspense } from "react";

// Old bookmarks to /matters still work after the rename to /claims.
export default function LegacyMattersRedirect({
  params,
}: {
  params: Promise<{ path?: string[] }>;
}) {
  return (
    <Suspense fallback={null}>
      <Redirect params={params} />
    </Suspense>
  );
}

async function Redirect({ params }: { params: Promise<{ path?: string[] }> }) {
  const { path = [] } = await params;
  return redirect(`/claims${path.length > 0 ? `/${path.join("/")}` : ""}`);
}
