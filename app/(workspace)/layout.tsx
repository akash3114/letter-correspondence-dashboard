import type { ReactNode } from "react";
import { AppSidebar } from "@/components/app-sidebar";

export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-[#f6f8fa] xl:flex">
      <AppSidebar />
      <div className="min-w-0 flex-1">
        <header className="border-b border-slate-200/80 bg-white">
          <div className="mx-auto flex h-16 max-w-[1600px] items-center justify-between px-5 sm:px-8">
            <div className="flex items-center gap-2 text-sm">
              <span className="font-medium text-slate-500">Workspace</span>
              <span aria-hidden="true" className="text-slate-300">
                /
              </span>
              <span className="font-semibold text-slate-900">
                Letters dashboard
              </span>
            </div>
            <div className="flex items-center gap-3">
              <span className="hidden rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-medium text-amber-800 sm:inline-flex">
                Admin preview
              </span>
              <div
                aria-label="Super Admin preview profile"
                className="flex size-9 items-center justify-center rounded-full bg-slate-900 text-xs font-semibold text-white"
              >
                SA
              </div>
            </div>
          </div>
        </header>
        <main className="mx-auto w-full max-w-[1600px] px-5 py-8 sm:px-8 sm:py-10">
          {children}
        </main>
      </div>
    </div>
  );
}
