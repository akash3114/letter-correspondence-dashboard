import { redirect } from "next/navigation";

type Props = {
  params: Promise<{ kind: string }>;
};

/** Keep old bookmarks working while the raw editors live under Advanced. */
export default async function LegacyWorkflowConfigPage({ params }: Props) {
  const { kind } = await params;
  redirect(`/admin/workflow/advanced/${kind}`);
}
