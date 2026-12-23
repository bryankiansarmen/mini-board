// Specs that change the database directly may only do so on a local MiniBoard
// stack. Other projects run Supabase on this kind of machine too, possibly on
// the port this app is configured for, so the container publishing the port
// must be one of these by exact name.
const GATEWAYS = [
  "supabase_kong_mini-board",
  "supabase_kong_mini-board-test",
];

// Returns the database container behind the app's API URL, or throws.
export function miniBoardDatabase(
  apiUrl: string | undefined,
  containersPublishing: (port: string) => string[],
): string {
  const url = apiUrl ? new URL(apiUrl) : null;
  if (!url?.port || !["127.0.0.1", "localhost"].includes(url.hostname)) {
    throw new Error(
      `Refusing to touch a database: ${apiUrl ?? "no API URL"} is not a local stack.`,
    );
  }

  const found = containersPublishing(url.port);
  if (found.length !== 1 || !GATEWAYS.includes(found[0])) {
    throw new Error(
      `Refusing to touch a database: port ${url.port} is published by ${found.join(", ") || "none"}, not by a MiniBoard gateway.`,
    );
  }
  return found[0].replace("supabase_kong_", "supabase_db_");
}
