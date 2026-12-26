import { execFileSync } from "node:child_process";
import { miniBoardDatabase } from "./database-guard";

try {
  process.loadEnvFile(".env.local");
} catch {
  // Variables already set in the environment are enough.
}

let database: string | undefined;

// Call it in beforeAll, so that a run pointed at the wrong stack stops before
// it has done anything. Returns the database container's name.
export function connectDatabase() {
  database = miniBoardDatabase(process.env.NEXT_PUBLIC_SUPABASE_URL, (port) =>
    execFileSync("docker", [
      "ps",
      "--filter",
      `publish=${port}`,
      "--format",
      "{{.Names}}",
    ])
      .toString()
      .split("\n")
      .map((name) => name.trim())
      .filter(Boolean),
  );
  return database;
}

export function sql(statement: string) {
  if (!database) throw new Error("Call connectDatabase() first.");
  execFileSync("docker", [
    "exec",
    database,
    "psql",
    "-U",
    "postgres",
    "-v",
    "ON_ERROR_STOP=1",
    "-c",
    statement,
  ]);
}
