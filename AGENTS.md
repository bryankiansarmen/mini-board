# MiniBoard

A real-time Kanban board for small teams, where card moves sync live to everyone viewing the board.

## Commands

| Task                                        | Command                                                                                  |
| ------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Run locally                                 | `npm run dev`                                                                            |
| All checks before a PR                      | `npm run format:check && npm run lint && npm run typecheck && npm test && npm run build` |
| Database tests, with local Supabase running | `npm run test:integration`                                                               |
| Browser tests, with local Supabase running  | `npm run test:e2e`                                                                       |

## Project rules

- Postgres Row-Level Security decides who can do what. Don't duplicate or replace it in application code.
- Only Route Handlers import the service-role client, because it bypasses Row-Level Security. Lint enforces this.
- Stores in `lib/store` don't import React, so they can be tested without a browser. Lint enforces this.
- The database and browser tests run in CI. Run them locally first when a change touches policies, migrations, real-time sync or drag and drop.

## Building a ticket

- One ticket per session. The owner starts it with `/mattpocock-skills:implement #<ticket>`.
- Start only when every ticket that blocks it is closed.
- Get the change reviewed before opening the PR, by an agent that did not see the build. A migration also needs a second review, from a new session that the owner starts.
- Put a migration in its own PR. Give the owner a separate ticket for applying it, and set that ticket as a blocker of the app change that needs it.
- Write the PR description from `.github/pull_request_template.md`, even if a skill brings its own template. CI checks it, except for PRs that change only `docs/` and `GLOSSARY.md`, such as specs.
- After the PR, stop and give the owner the command for the next ticket. Don't start it in the same session, even if asked to proceed.

## Gates

The owner alone chooses ideas, approves specs, merges PRs and releases to production.
Agents also never spend money or touch production data. A hook blocks the common commands.
When one is blocked, stop and ask: don't look for another route.

Merging to `main` releases to production. See "Deployment" in `README.md`.

## Agent skills

### Issue tracker

Tickets are GitHub Issues; specs are files in `docs/specs/`. See `docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/`. See `docs/agents/domain.md`.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
