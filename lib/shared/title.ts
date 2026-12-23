export const CARD_TITLE_MAX = 200;
// Boards, columns and workspaces.
export const NAME_MAX = 80;

export function parseTitle(
  raw: unknown,
  subject: string,
  max: number,
): { ok: true; title: string } | { ok: false; error: string } {
  const title = typeof raw === "string" ? raw.trim() : "";
  if (!title) {
    return { ok: false, error: `${subject} is required.` };
  }
  if (title.length > max) {
    return {
      ok: false,
      error: `${subject} must be ${max} characters or fewer.`,
    };
  }
  return { ok: true, title };
}
