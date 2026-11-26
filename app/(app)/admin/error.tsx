"use client";

import { useEffect } from "react";

export default function AdminError({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="space-y-4 rounded-lg border p-6" role="alert">
      <h2 className="text-lg font-semibold">
        This administration page could not complete that request
      </h2>
      <p className="text-muted-foreground text-sm">
        The change may not have been saved. Reload the page to check the current
        state, then try again or contact support if it continues.
      </p>
      <button
        className="bg-primary text-primary-foreground rounded-md px-3 py-2 text-sm font-medium"
        onClick={() => retry()}
        type="button"
      >
        Try again
      </button>
    </div>
  );
}
