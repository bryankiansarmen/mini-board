// The next enabled item from `current` in the direction of `step`, wrapping at
// the ends. Returns `current` when every item is disabled. `current` may be -1
// or `items.length` to search from outside the list.
export function nextEnabledIndex(
  items: { disabled?: boolean }[],
  current: number,
  step: 1 | -1,
): number {
  const count = items.length;
  for (let moved = 1; moved <= count; moved += 1) {
    const index = (current + step * moved + count * 2) % count;
    if (!items[index]!.disabled) return index;
  }
  return current;
}
