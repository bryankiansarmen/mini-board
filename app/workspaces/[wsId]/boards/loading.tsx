export default function WorkspaceBoardsLoading() {
  return (
    <main
      className="flex min-h-full flex-1 flex-col"
      aria-label="Loading boards"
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

      <section className="mx-auto w-full max-w-4xl flex-1 px-6 py-8">
        <div className="mb-8 rounded-lg border border-[var(--color-border)] p-5">
          <div className="mb-3 h-5 w-32 animate-pulse rounded bg-[var(--color-surface-raised)]" />
          <div className="h-10 w-full animate-pulse rounded bg-[var(--color-surface-raised)]" />
        </div>

        <div
          className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
          aria-label="Loading board cards"
        >
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-28 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-4"
            >
              <div className="h-5 w-3/4 animate-pulse rounded bg-[var(--color-surface-raised)]" />
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}
