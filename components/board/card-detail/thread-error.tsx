export const SAVE_FAILED =
  "Couldn't save. Check your connection and try again.";

export function ThreadError({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <div
      role="alert"
      className="mb-2 flex items-center gap-3 text-xs text-[var(--color-danger)]"
    >
      <p>{message}</p>
      <button
        type="button"
        onClick={onRetry}
        className="font-medium underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-[var(--color-accent)]"
      >
        Retry
      </button>
    </div>
  );
}
