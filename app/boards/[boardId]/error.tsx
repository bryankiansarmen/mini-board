"use client";

import { ErrorState } from "@/components/ui/error-state";

export default function BoardError({
  retry,
}: {
  error: Error;
  retry: () => void;
}) {
  return <ErrorState title="Couldn't load this board." onRetry={retry} />;
}
