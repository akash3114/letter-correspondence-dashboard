"use client";

import { useRouter } from "next/navigation";
import type { ReactNode } from "react";

export function ClickableRegisterRow({
  children,
  matterId,
}: {
  children: ReactNode;
  matterId: string;
}) {
  const router = useRouter();

  return (
    <tr
      className="cursor-pointer transition-colors hover:bg-teal-50/60"
      onClick={(event) => {
        if (
          event.target instanceof Element &&
          event.target.closest("a, button, input, select, textarea")
        ) {
          return;
        }
        router.push(`/claims/${matterId}`);
      }}
    >
      {children}
    </tr>
  );
}
