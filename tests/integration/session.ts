import { spawn } from "node:child_process";
import { connectDatabase } from "../e2e/database";

// Transactions that a test keeps open, which the API can't do: it commits each
// call. They run as a signed-in person, so Row-Level Security applies.

type Person = { id: string };

let database: string;

// Call it in beforeAll. It refuses anything but a local MiniBoard stack.
export function connect() {
  database = connectDatabase();
}

// A call of a database function that takes ids.
export type Call = { name: string; args: Record<string, string | null> };

export function statementFor({ name, args }: Call) {
  const values = Object.entries(args).map(
    ([arg, id]) => `${arg} => ${id === null ? "null" : `'${id}'`}`,
  );
  return `select * from ${name}(${values.join(", ")})`;
}

function openSession() {
  const psql = spawn("docker", [
    ...["exec", "-i", database, "psql", "-U", "postgres"],
    ...["-v", "ON_ERROR_STOP=1", "-qAt"],
  ]);
  let output = "";
  let errors = "";
  let step = 0;
  psql.stdout.on("data", (chunk) => (output += chunk));
  psql.stderr.on("data", (chunk) => (errors += chunk));
  const closed = new Promise<void>((resolve) =>
    psql.on("close", () => resolve()),
  );

  return {
    // Runs one statement and returns what it printed. A failure ends the
    // session, which rolls back.
    async run(statement: string): Promise<string> {
      const marker = `step-${(step += 1)}-done`;
      output = "";
      const printed = new Promise<string>((resolve) => {
        const check = () => {
          const end = output.indexOf(marker);
          if (end === -1) return;
          psql.stdout.off("data", check);
          resolve(output.slice(0, end).trim());
        };
        psql.stdout.on("data", check);
      });
      psql.stdin.write(`${statement};\n\\echo ${marker}\n`);
      return Promise.race([
        printed,
        closed.then(() => {
          throw new Error(errors || "The database session ended.");
        }),
      ]);
    },
    async close() {
      psql.stdin.end();
      await closed;
    },
  };
}

function identify({ id }: Person) {
  const claims = JSON.stringify({ sub: id, role: "authenticated" });
  return `select set_config('request.jwt.claims', '${claims}', true)`;
}

// Changing a table can deadlock with other test files. This gives up before
// Postgres looks for a deadlock (after a second), and tries again.
async function changingTables(
  statements: string[],
  attempts = 20,
): Promise<void> {
  const session = openSession();
  try {
    await session.run("begin");
    await session.run("set local lock_timeout = '500ms'");
    for (const statement of statements) await session.run(statement);
  } catch (error) {
    if (attempts > 1 && String(error).includes("due to lock timeout")) {
      return changingTables(statements, attempts - 1);
    }
    throw error;
  } finally {
    await session.close();
  }
}

export function alterTable(statement: string) {
  return changingTables([statement, "commit"]);
}

// Runs the statements in one transaction that is never saved. The person is
// signed in, but the role is left to the statements so they can prepare first.
export function inRolledBackTransaction(person: Person, statements: string[]) {
  return changingTables([identify(person), ...statements, "rollback"]);
}

// Runs a statement as the person and leaves its transaction open.
export async function holdOpen(person: Person, work: Call | string) {
  const session = openSession();
  // Connected before anything waits: connecting can be slow, and the one that
  // waits is cancelled after 8 seconds.
  const watcher = openSession();
  try {
    await watcher.run("select 1");
    await session.run("begin");
    const pid = await session.run("select pg_backend_pid()");
    await session.run(identify(person));
    await session.run("set local role authenticated");
    await session.run(typeof work === "string" ? work : statementFor(work));

    return {
      // Commits as soon as another transaction waits for this one. Fails if
      // none does, because then the two did not overlap.
      async commitOnceBlocking() {
        try {
          const deadline = Date.now() + 5000;
          const waiting = `select count(*) from pg_stat_activity
            where ${pid} = any(pg_blocking_pids(pid))`;
          while ((await watcher.run(waiting)) === "0") {
            if (Date.now() > deadline) {
              throw new Error("Nothing waited for the open transaction.");
            }
          }
          await session.run("commit");
        } finally {
          await watcher.close();
          await session.close();
        }
      },
    };
  } catch (error) {
    await watcher.close();
    await session.close();
    throw error;
  }
}
