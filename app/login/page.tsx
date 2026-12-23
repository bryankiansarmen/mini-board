import type { Metadata } from "next";
import { LoginForm } from "@/components/auth/login-form";
import {
  authErrorMessage,
  firstParam,
  safeNextPath,
} from "@/lib/auth/redirect";

export const metadata: Metadata = {
  title: "Log in | MiniBoard",
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string | string[]; next?: string | string[] }>;
}) {
  const params = await searchParams;
  const error = authErrorMessage(firstParam(params.error));
  const rawNext = firstParam(params.next);
  const next = rawNext ? safeNextPath(rawNext) : undefined;

  return (
    <main className="flex min-h-full flex-1 items-center justify-center bg-[var(--color-surface-secondary)] px-4 py-12">
      <LoginForm oauthError={error} next={next} />
    </main>
  );
}