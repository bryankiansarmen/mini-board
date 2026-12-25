"use client";

import { ErrorState } from "@/components/ui/error-state";

export default function AppError({
  retry,
}: {
  error: Error;
  retry: () => void;
}) {
  return <ErrorState title="Something went wrong." onRetry={retry} />;
}
