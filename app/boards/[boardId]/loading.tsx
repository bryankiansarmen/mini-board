export default function BoardLoading() {
  return (
    <main
      className="flex h-dvh min-h-[28rem] flex-col"
      aria-label="Loading board"
    >
      {/* Top accent loading bar */}
      <div className="h-1 w-full overflow-hidden bg-[var(--color-surface-raised)]">
        <div className="h-full w-1/3 animate-[pulse_1s_infinite] bg-[var(--color-accent)]" />
      </div>

      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--color-border)] px-4 py-3 sm:px-6">
        <div>
          <div className="h-5 w-40 animate-pulse rounded bg-[var(--color-surface-raised)]" />
          <div className="h-7 w-36 animate-pulse rounded bg-[var(--color-surface-raised)]" />
        </div>
        <div className="h-9 w-32 animate-pulse rounded bg-[var(--color-surface-raised)]" />
      </header>

      <div className="flex shrink-0 justify-end px-4 py-2 sm:px-6">
        <div className="h-8 w-20 animate-pulse rounded bg-[var(--color-surface-raised)]" />
      </div>

      <div
        className="flex min-h-0 flex-1 items-start gap-4 overflow-hidden px-4 pb-4 pt-1 sm:px-6"
        aria-label="Loading columns"
      >
        {[1, 2, 3].map((colIndex) => (
          <div
            key={colIndex}
            className="w-72 flex-shrink-0 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-raised)] p-4"
          >
            <div className="mb-4 flex items-center justify-between">
              <div className="h-5 w-28 animate-pulse rounded bg-[var(--color-surface)]" />
              <div className="h-5 w-6 animate-pulse rounded bg-[var(--color-surface)]" />
            </div>
            <div className="space-y-3">
              {[1, 2].map((cardIndex) => (
                <div
                  key={cardIndex}
                  className="h-16 rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] p-3"
                >
                  <div className="h-4 w-3/4 animate-pulse rounded bg-[var(--color-surface-raised)]" />
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </main>
  );
}
