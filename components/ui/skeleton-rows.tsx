export function SkeletonRows({
  label,
  rows = 2,
}: {
  label: string;
  rows?: number;
}) {
  return (
    <div role="status" aria-label={label} className="space-y-2">
      {Array.from({ length: rows }, (_, index) => (
        <div
          key={index}
          className="h-5 rounded bg-[var(--color-surface-raised)] motion-safe:animate-pulse"
        />
      ))}
    </div>
  );
}
