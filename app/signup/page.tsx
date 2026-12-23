import type { Metadata } from "next";
import { SignupForm } from "@/components/auth/signup-form";
import { firstParam, safeNextPath } from "@/lib/auth/redirect";

export const metadata: Metadata = {
  title: "Sign up | MiniBoard",
};

export default async function SignupPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const rawNext = firstParam((await searchParams).next);
  const next = rawNext ? safeNextPath(rawNext) : undefined;

  return (
    <main className="flex min-h-full flex-1 items-center justify-center bg-[var(--color-surface-secondary)] px-4 py-12">
      <SignupForm next={next} />
    </main>
  );
}