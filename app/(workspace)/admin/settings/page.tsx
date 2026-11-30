import { Suspense } from "react";
import { notFound } from "next/navigation";
import { PageHeader, PageLoading } from "@/components/page-header";
import { SettingForm } from "@/components/settings/settings-form";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/authz";
import { SETTING_DEFINITIONS } from "@/lib/workflow-config";

export default function SettingsPage() {
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader
        eyebrow="Administration"
        title="System settings"
        description="Super Admin only. Values are validated before storage and every change is audited."
      />
      <Suspense fallback={<PageLoading />}>
        <SettingsList />
      </Suspense>
    </div>
  );
}

async function SettingsList() {
  const user = await requireUser();
  if (user.role.key !== "SUPER_ADMIN" || !can(user, "configure")) notFound();

  const { db } = await import("@/lib/db");
  const rows = await db.setting.findMany({
    where: { key: { in: Object.keys(SETTING_DEFINITIONS) } },
    select: { key: true, value: true },
  });
  const byKey = new Map(rows.map((row) => [row.key, row.value]));

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {Object.entries(SETTING_DEFINITIONS).map(([key, definition]) => (
        <SettingForm
          description={definition.description}
          key={key}
          settingKey={key}
          value={JSON.stringify(byKey.get(key) ?? null, null, 2)}
        />
      ))}
    </div>
  );
}
