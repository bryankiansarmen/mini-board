// PreToolUse hook: stops agents from passing the human-only gates
// (merge, production release, production data). Exit 2 blocks the command.
// This prevents mistakes; it is not a security boundary.
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const PROTECTED = new Set(["main", "master"]);
const RUNNERS = new Set(["npx", "bunx", "pnpx"]);
const SHELLS = new Set(["bash", "sh", "zsh", "pwsh", "powershell"]);
const WRAPPERS = new Set([
  "env",
  "sudo",
  "command",
  "time",
  "timeout",
  "xargs",
  "nohup",
  "nice",
  "exec",
]);

/** Reads the $(...) that starts at `start`, returning its contents and last index. */
function substitution(line, start) {
  let depth = 0;
  for (let i = start + 1; i < line.length; i++) {
    if (line[i] === "(") depth++;
    else if (line[i] === ")" && --depth === 0)
      return { inner: line.slice(start + 2, i), end: i };
  }
  return null;
}

/** Splits a command line into simple commands, each a list of words. */
export function parse(line) {
  const commands = [];
  let words = [];
  let word = null;
  let quote = null;
  const endWord = () => {
    if (word !== null) words.push(word);
    word = null;
  };
  const endCommand = () => {
    endWord();
    if (words.length) commands.push(words);
    words = [];
  };
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      const sub =
        quote === '"' && c === "$" && line[i + 1] === "("
          ? substitution(line, i)
          : null;
      if (c === quote) quote = null;
      else if (sub) {
        // Runs even inside double quotes. Heredocs are skipped: they hold text, such as PR bodies.
        if (!sub.inner.includes("<<")) commands.push(...parse(sub.inner));
        i = sub.end;
      } else word += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      word ??= "";
    } else if (
      (c === "\\" || c === "`") &&
      /\r?\n/.test(line.slice(i + 1, i + 3))
    ) {
      endWord(); // line continuation
      i += line[i + 1] === "\r" ? 2 : 1;
    } else if (/[;&|\n(){}]/.test(c)) {
      endCommand();
    } else if (/\s/.test(c)) {
      endWord();
    } else {
      word = (word ?? "") + c;
    }
  }
  endCommand();
  return commands;
}

function currentBranch(cwd) {
  try {
    return execFileSync("git", ["symbolic-ref", "--short", "HEAD"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
}

/** Splits git's own options from the subcommand, following -C to its folder. */
function readGit(args, cwd) {
  let i = 0;
  while (args[i]?.startsWith("-")) {
    if (args[i] === "-C") cwd = resolve(cwd, args[i + 1] ?? ".");
    i += args[i] === "-C" || args[i] === "-c" ? 2 : 1;
  }
  return { cwd, action: args[i], rest: args.slice(i + 1) };
}

/** Returns the branch a command moves to, or null when that isn't clear. */
function switchedTo({ action, rest }) {
  if (action !== "switch" && action !== "checkout") return null;
  const at = rest.findIndex((a) =>
    /^(-[bBcC]|--create|--force-create)$/.test(a),
  );
  if (at >= 0) return rest[at + 1] ?? null;
  const target = rest.find((a) => !a.startsWith("-"));
  // "checkout" also takes file paths, so only trust it for a protected branch.
  if (rest.includes("--") || !target) return null;
  return action === "switch" || PROTECTED.has(target) ? target : null;
}

function checkGit({ cwd, action, rest }, branchOf) {
  if (action !== "push") return null;

  const flags = rest.filter((a) => a.startsWith("-"));
  const refs = rest.filter((a) => !a.startsWith("-")).slice(1);
  if (
    flags.some(
      (f) =>
        /^--(force|mirror|all|delete|prune)/.test(f) || /^-[a-z]*[fd]/.test(f),
    ) ||
    refs.some((r) => r.startsWith("+") || r.startsWith(":"))
  ) {
    return "force, bulk and deleting pushes are for the owner";
  }
  if (
    flags.some((f) => /^--(tags|follow-tags)$/.test(f)) ||
    refs.some((r) => r === "tag" || /(^|:)(refs\/tags\/|v\d+(\.\d+)*$)/.test(r))
  ) {
    return "version tags are the owner's gate";
  }
  const targets = refs.length ? refs.map((r) => r.split(":").pop()) : ["HEAD"];
  for (const target of targets) {
    const branch =
      target === "HEAD" || target === "@"
        ? branchOf(cwd)
        : target.replace(/^refs\/heads\//, "");
    if (PROTECTED.has(branch)) {
      return `pushing to ${branch} skips the merge gate; push a named branch and open a PR`;
    }
  }
  return null;
}

function checkGh(allArgs) {
  // -R and --repo may come before the subcommand, so set them aside.
  const args = allArgs.filter(
    (a, i) =>
      !/^(-R|--repo\b)/.test(a) && !["-R", "--repo"].includes(allArgs[i - 1]),
  );
  const [group, action] = args;
  const text = args.join(" ");
  if (group === "pr" && action === "merge")
    return "merging is the owner's gate";
  if (
    group === "pr" &&
    action === "review" &&
    /(^| )(--approve|-a)( |$)/.test(text)
  ) {
    return "approving a PR is the owner's gate";
  }
  if (group === "release" && ["create", "edit", "delete"].includes(action)) {
    return "releasing is the owner's gate";
  }
  if (group === "workflow" && action === "run")
    return "workflow runs can release; ask the owner";
  if (
    group === "repo" &&
    ["delete", "edit", "archive", "rename"].includes(action)
  ) {
    return "repository settings belong to the owner";
  }
  if (group === "api") {
    if (/mergePullRequest|enablePullRequestAutoMerge/.test(text))
      return "merging is the owner's gate";
    const method = /(?:--method|-X)[ =]?(\w+)/i.exec(text)?.[1].toUpperCase();
    const writes = method
      ? method !== "GET"
      : /(^| )(-f|-F|--field|--raw-field|--input)/.test(text);
    if (
      writes &&
      /\/(merge|merges|protection|rulesets|dispatches|releases)\b|\/git\/refs/.test(
        text,
      )
    ) {
      return "this API call passes a gate or changes its protection";
    }
  }
  return null;
}

function checkVercel(args) {
  const text = args.join(" ");
  if (/(^| )--prod\b|--target[ =]production\b/.test(text)) {
    return "production deployment is the owner's gate";
  }
  if (["promote", "rollback", "alias", "remove", "rm"].includes(args[0])) {
    return "changing production is the owner's gate";
  }
  if (/^(env (?!ls\b|list\b)|pull\b).*\bproduction\b/.test(text)) {
    return "production variables belong to the owner";
  }
  return null;
}

function checkRender(args) {
  const words = args.filter(
    (a, i) => !a.startsWith("-") && !["-o", "--output"].includes(args[i - 1]),
  );
  if (["restart", "ssh", "psql", "pgcli", "kv-cli"].includes(words[0])) {
    return "changing or entering a hosted service is the owner's gate";
  }
  if (
    ["create", "update", "delete", "cancel", "suspend", "resume"].includes(
      words[1],
    )
  ) {
    return "changing a hosted service is the owner's gate";
  }
  return null;
}

/** npm, pnpm and yarn. A script's name is the only clue to what it does. */
function checkPackageManager(args) {
  const words = args.filter((a) => !a.startsWith("-"));
  if (words[0] === "publish") return "publishing is the owner's gate";
  const at = words.findIndex((a) => a === "run" || a === "run-script");
  const script = words[at + 1] ?? "";
  if (/^(deploy|release)(:prod(uction)?)?$/.test(script)) {
    return "deploying and releasing are the owner's gate";
  }
  return null;
}

function checkSupabase(args) {
  const text = args.join(" ");
  const local = args.includes("--local");
  const remote = /--(linked|db-url)\b/.test(text);
  if (/^db push\b/.test(text) && !local)
    return "remote migrations are the owner's gate";
  if (/^migration repair\b/.test(text) && !local)
    return "remote migrations are the owner's gate";
  if (/^(db reset|migration (up|down))\b/.test(text) && remote) {
    return "remote database changes are the owner's gate";
  }
  if (
    /^(functions (deploy|delete)|secrets (set|unset)|config push|projects (create|delete))\b/.test(
      text,
    )
  ) {
    return "changing the hosted project is the owner's gate";
  }
  return null;
}

/** Returns the reason a command is blocked, or null when it may run. */
export function check(line, cwd = process.cwd(), branchOf = currentBranch) {
  cwd = resolve(cwd);
  const switched = new Map(); // folder -> branch an earlier command in this line moved to
  const branchIn = (folder) => switched.get(folder) ?? branchOf(folder);
  for (let words of parse(line)) {
    let wrapped = false;
    while (
      /^\w+=/.test(words[0] ?? "") ||
      WRAPPERS.has(words[0]) ||
      (wrapped && /^(-|\d+(\.\d+)?[smhd]?$)/.test(words[0] ?? ""))
    ) {
      wrapped ||= WRAPPERS.has(words[0]); // then skip the wrapper's own flags and durations
      words = words.slice(1);
    }
    if (
      RUNNERS.has(words[0]) ||
      (words[0] === "pnpm" && ["dlx", "exec"].includes(words[1])) ||
      (words[0] === "npm" && ["exec", "x"].includes(words[1]))
    ) {
      words = words.slice(RUNNERS.has(words[0]) ? 1 : 2);
      while (words[0]?.startsWith("-")) words = words.slice(1);
    }
    if (!words.length) continue;

    const name = words[0]
      .split(/[\\/]/)
      .pop()
      .replace(/\.(exe|cmd|ps1)$/i, "")
      .replace(/(.)@.*$/, "$1")
      .toLowerCase();
    const args = words.slice(1);
    let reason = null;
    if (name === "cd" || name === "set-location")
      cwd = resolve(cwd, args[args.length - 1] ?? ".");
    else if (name === "git") {
      const git = readGit(args, cwd);
      reason = checkGit(git, branchIn);
      const branch = switchedTo(git);
      if (branch) switched.set(git.cwd, branch);
    } else if (name === "gh") reason = checkGh(args);
    else if (name === "vercel" || name === "vc") reason = checkVercel(args);
    else if (name === "supabase") reason = checkSupabase(args);
    else if (name === "render") reason = checkRender(args);
    else if (name === "prisma" && /^migrate deploy\b/.test(args.join(" "))) {
      reason = "remote migrations are the owner's gate";
    } else if (["npm", "pnpm", "yarn"].includes(name))
      reason = checkPackageManager(args);
    else if (name === "eval") reason = check(args.join(" "), cwd, branchIn);
    else if (name === "cmd") {
      const at = args.findIndex((a) => /^\/+[ck]$/i.test(a));
      if (at >= 0) reason = check(args.slice(at + 1).join(" "), cwd, branchIn);
    } else if (SHELLS.has(name)) {
      const at = args.findIndex((a) => /^-(\w*c|command)$/i.test(a));
      if (at >= 0) reason = check(args.slice(at + 1).join(" "), cwd, branchIn);
    }
    if (reason) return reason;
  }
  return null;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  let input = "";
  for await (const chunk of process.stdin) input += chunk;
  let reason;
  try {
    const event = JSON.parse(input);
    reason = check(event.tool_input?.command ?? "", event.cwd);
  } catch (error) {
    reason = `the gate check failed (${error.message}), so the command was not allowed`;
  }
  if (reason) {
    console.error(
      `Blocked: ${reason}. Stop and ask the owner to do this step.`,
    );
    process.exit(2);
  }
}
