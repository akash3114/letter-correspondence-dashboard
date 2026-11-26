import { redirect } from "next/navigation";

// Old bookmarks to /matters still work after the rename to /claims.
export default async function LegacyMattersRedirect({
  params,
}: {
  params: Promise<{ path?: string[] }>;
}) {
  const { path = [] } = await params;
  redirect(`/claims${path.length > 0 ? `/${path.join("/")}` : ""}`);
}
