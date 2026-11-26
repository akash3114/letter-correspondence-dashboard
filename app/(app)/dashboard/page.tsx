import { Suspense } from "react";
import { requireUser } from "@/lib/auth";

export default function DashboardPage() {
  return (
    <section className="space-y-3">
      <p className="text-muted-foreground text-sm font-medium">Dashboard</p>
      <Suspense
        fallback={
          <h1 className="text-3xl font-semibold tracking-tight" role="status">
            Loading your welcome...
          </h1>
        }
      >
        <Welcome />
      </Suspense>
      <p className="text-muted-foreground max-w-2xl text-sm leading-6">
        Your account is ready. Matter registers and reporting will be added in
        their planned phases.
      </p>
    </section>
  );
}

async function Welcome() {
  const user = await requireUser();

  return (
    <h1 className="text-3xl font-semibold tracking-tight">
      Welcome, {user.displayName}
    </h1>
  );
}
