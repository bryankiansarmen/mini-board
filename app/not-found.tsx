import Link from "next/link";

export default function NotFound() {
  return (
    <main className="flex min-h-full flex-1 flex-col items-center justify-center gap-4 px-6 py-16 text-center">
      <h1 className="text-lg font-semibold text-[var(--color-text-primary)]">
        Page not found
      </h1>
      <Link
        href="/workspaces"
        className="text-sm text-[var(--color-accent)] underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-[var(--color-accent)]"
      >
        Go to your workspaces
      </Link>
    </main>
  );
}
