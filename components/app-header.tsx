import Link from "next/link";
import { LogoutButton } from "@/components/auth/logout-button";
import { ThemeToggle } from "@/components/theme-toggle";
import { logout } from "@/lib/auth/actions";

// The header of every signed-in page. `children` sit before the theme toggle.
export function AppHeader({
  title,
  crumbs,
  children,
}: {
  title: string;
  crumbs: { label: string; href: string }[];
  children?: React.ReactNode;
}) {
  return (
    <header className="flex shrink-0 items-center gap-3 border-b border-[var(--color-border)] px-4 py-3 sm:px-6">
      <div className="min-w-0 flex-1">
        {crumbs.length > 0 && (
          <nav aria-label="Breadcrumb">
            <ol className="flex text-sm text-[var(--color-text-secondary)]">
              {crumbs.map((crumb, index) => (
                <li
                  key={crumb.href}
                  // Only the last one, the longest as a rule, gives up room.
                  className={`flex ${index < crumbs.length - 1 ? "shrink-0" : "min-w-0"}`}
                >
                  {index > 0 && (
                    <span aria-hidden="true" className="px-1.5">
                      /
                    </span>
                  )}
                  {/* Inset, so that truncation does not clip the outline. */}
                  <Link
                    href={crumb.href}
                    className="truncate transition-colors hover:text-[var(--color-accent)] focus-visible:-outline-offset-2"
                  >
                    {crumb.label}
                  </Link>
                </li>
              ))}
            </ol>
          </nav>
        )}
        <h1
          title={title}
          className="truncate text-lg font-semibold text-[var(--color-text-primary)]"
        >
          {title}
        </h1>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        {children}
        {/* Holds the place of the toggle, which appears after hydration. */}
        <div className="h-9 w-9">
          <ThemeToggle />
        </div>
        <form action={logout}>
          <LogoutButton />
        </form>
      </div>
    </header>
  );
}
