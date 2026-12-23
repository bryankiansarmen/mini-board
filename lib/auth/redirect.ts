const DEFAULT_PATH = "/workspaces";

// Never resolved: it only reveals whether a value escapes to another origin.
const PARSE_ORIGIN = "http://internal.invalid";

// Returning to any of these after signing in would be a dead end.
const AUTH_PATHS = ["/login", "/signup", "/auth"];

const AUTH_ERRORS = new Map([
  ["google_auth_failed", "Google sign-in didn't complete. Please try again."],
]);

export function safeNextPath(raw: string | null | undefined): string {
  if (!raw?.startsWith("/") || !URL.canParse(raw, PARSE_ORIGIN)) {
    return DEFAULT_PATH;
  }

  const { origin, pathname, search, hash } = new URL(raw, PARSE_ORIGIN);
  const isAuthPath = AUTH_PATHS.some(
    (path) => pathname === path || pathname.startsWith(`${path}/`),
  );

  // A path such as "/.//host" parses to "//host", which browsers read as
  // another site.
  if (origin !== PARSE_ORIGIN || pathname.startsWith("//") || isAuthPath) {
    return DEFAULT_PATH;
  }

  return `${pathname}${search}${hash}`;
}

// Only known codes are shown, so a crafted link cannot put its own text on the
// sign-in page.
export function authErrorMessage(code: string | undefined): string | undefined {
  return code === undefined ? undefined : AUTH_ERRORS.get(code);
}

export function firstParam(
  value: string | string[] | undefined,
): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}
