import {
  isConnectionLost,
  type RealtimeStatus,
} from "@/lib/realtime/subscribe";

export function ConnectionBanner({ status }: { status: RealtimeStatus }) {
  // The live region stays mounted so that screen readers announce the message
  // when it is added. On a narrow screen it covers part of the header, which has
  // to keep working for as long as the connection is lost.
  return (
    <div
      role="status"
      className="pointer-events-none fixed left-1/2 top-4 z-50 -translate-x-1/2"
    >
      {isConnectionLost(status) && (
        <p className="rounded-lg border border-[var(--color-danger)] bg-[var(--color-surface)] px-4 py-2 text-sm text-[var(--color-danger)] shadow-xl">
          Lost connection to MiniBoard — reconnecting…
        </p>
      )}
    </div>
  );
}
