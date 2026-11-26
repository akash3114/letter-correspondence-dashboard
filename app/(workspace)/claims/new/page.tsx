import { PageHeader } from "@/components/page-header";

export default function NewClaimPage() {
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader
        description="Record a new claim or notice together with the letter that started it. You can add more letters now, or later from the claim page."
        eyebrow="Claims"
        title="New claim"
      />
      <div
        role="status"
        className="rounded-xl border border-amber-200 bg-amber-50 px-6 py-5 text-sm text-amber-900"
      >
        Claim creation is temporarily unavailable because attachments require
        malware scanning, which is not yet connected.
      </div>
    </div>
  );
}
