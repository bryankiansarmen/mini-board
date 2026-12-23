"use client";

import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ErrorState } from "@/components/ui/error-state";

// A refetch that fails must not take down a board that is already open, along
// with its open card and unsaved text. This holds on to the last board that
// loaded and renders that same element again, so nothing inside it resets.
export function KeepLastGood({
  failed,
  children,
}: {
  failed: boolean;
  children: ReactNode;
}) {
  const router = useRouter();
  const [kept, setKept] = useState<ReactNode>(failed ? null : children);

  if (!failed && kept !== children) {
    setKept(children);
  }

  const shown = failed ? kept : children;

  if (!shown) {
    return (
      <ErrorState
        title="Couldn't load this board."
        onRetry={() => router.refresh()}
      />
    );
  }

  return (
    <>
      {shown}
      {/* Above the card dialog, so that Retry works while a card is open. The
          live region stays mounted so that screen readers announce it. */}
      <div
        role="status"
        className="fixed bottom-4 left-1/2 z-[60] -translate-x-1/2"
      >
        {failed && (
          <div className="flex items-center gap-3 whitespace-nowrap rounded-lg border border-[var(--color-danger)] bg-[var(--color-surface)] px-4 py-2 text-sm text-[var(--color-danger)] shadow-xl">
            <p>Couldn&apos;t refresh this board.</p>
            <button
              type="button"
              onClick={() => router.refresh()}
              className="font-medium underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-[var(--color-accent)]"
            >
              Retry
            </button>
          </div>
        )}
      </div>
    </>
  );
}
