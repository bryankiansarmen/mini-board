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
- Merging to `main` releases to production, and migrations are applied by hand. See "Deployment" in `README.md`.
- Use the terms in `GLOSSARY.md`.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
