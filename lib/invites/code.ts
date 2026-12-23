// Alphabet deliberately excludes ambiguous characters (0/O, 1/I/L) so a
// shareable code like "7F3K-9QXR" can be read aloud without confusion.
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const SEGMENT_LENGTH = 4;
const CODE_LENGTH = SEGMENT_LENGTH * 2;

function withSeparator(characters: string): string {
  return `${characters.slice(0, SEGMENT_LENGTH)}-${characters.slice(SEGMENT_LENGTH)}`;
}

export function generateInviteCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(CODE_LENGTH));
  // The 32 characters divide the 256 byte values evenly, so none is favoured.
  const characters = Array.from(
    bytes,
    (byte) => CODE_ALPHABET[byte % CODE_ALPHABET.length],
  );
  return withSeparator(characters.join(""));
}

// Accepts a code as people type it: any case, with or without the separator.
// Anything that cannot be a code is only tidied, so that the lookup rejects it.
export function normalizeInviteCode(raw: string): string {
  const tidied = raw.trim().toUpperCase();
  const characters = tidied.replace(/[\s-]/g, "");
  return characters.length === CODE_LENGTH
    ? withSeparator(characters)
    : tidied;
}
