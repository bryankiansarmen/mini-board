import type { RealtimeStatus } from "@/lib/realtime/subscribe";

const LOST: RealtimeStatus[] = ["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"];

export function ConnectionBanner({ status }: { status: RealtimeStatus }) {
  // The live region stays mounted so that screen readers announce the message
  // when it is added.
  return (
    <div role="status" className="fixed left-1/2 top-4 z-50 -translate-x-1/2">
      {LOST.includes(status) && (
        <p className="rounded-lg border border-[var(--color-danger)] bg-[var(--color-surface)] px-4 py-2 text-sm text-[var(--color-danger)] shadow-xl">
          Lost connection to MiniBoard — reconnecting…
        </p>
      )}
    </div>
  );
}
