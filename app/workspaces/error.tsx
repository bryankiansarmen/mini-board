"use client";

import { ErrorState } from "@/components/ui/error-state";

export default function WorkspacesError({
  retry,
}: {
  error: Error;
  retry: () => void;
}) {
  return <ErrorState title="Couldn't load your workspaces." onRetry={retry} />;
}
