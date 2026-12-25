# Keep saved column changes on screen

## Problem

When someone renames or reorders a column, stale data can briefly undo the change on screen. The column jumps back, then corrects itself. It affects anyone editing a board, most of all with teammates active.

Pull request #4 fixed this for cards. Columns were left out because they have no `updated_at`, so the board can't tell an older version from a newer one.

The cause comes from reading the code. Nobody has reproduced it yet, so the work starts there.

## Goal

A saved column rename, reorder or deletion never visibly reverts because of stale data, whether that data arrives by live event, page refresh or save response.

## Out of scope

- Card behaviour
- New column features
- Other real-time changes

## Design

### Column versions

- `columns` gets a non-null `updated_at`, which defaults to the current time.
- The database raises it on every update, by the same rule as cards: the current time, or 1 ms after the previous value if that is later. A value sent by the app is ignored.
- Cards and columns share one trigger function. The migration renames `set_card_updated_at()` to `set_updated_at()`. The existing card trigger follows the rename, so card behaviour doesn't change.

### Ignoring stale data

- The store compares each column it receives with the one it holds, and keeps the held one if the received one is older. This covers live events and page refreshes.
- If either version has no `updated_at`, the received one is accepted, as today.
- Reordering returns the saved column. The store applies it before it stops protecting the move, as it does for cards.
- Automatic re-spacing returns the full saved columns, not only their positions. Columns whose write failed keep their old position.
- Renaming needs no new response, because the refreshed board that comes with it carries the new version.
- A saved column is never added back if it was deleted in the meantime.

### Deleted columns

`updated_at` can't help here, because no held column is left to compare with.

- The board remembers a column's id once the user confirms its deletion, or once a delete event arrives.
- It never adds a remembered column that is not on screen, from any source.
- While a delete is being saved, the column stays on screen as it does today.
- If the delete fails, the id is forgotten.
- The ids are kept until the page is reloaded. Column ids are random and never reused, so this can't hide a new column.

This part is dropped if the bug doesn't reproduce. Deleting a column restarts the live subscription, and the Supabase client can discard events from the old one, so the case may not occur in practice.

## Tests

### Browser tests, written first

Each test holds back the live event of an earlier edit and releases it after a later change is saved. Edits are used because adding a column restarts the live subscription, so a held "added" event might be discarded and prove nothing.

| Case    | Steps                                                             | Expected                  |
| ------- | ----------------------------------------------------------------- | ------------------------- |
| Rename  | Rename A to B and hold the event, rename B to C, release it       | The title stays C         |
| Reorder | Move a column right and hold the event, move it back, release it  | The order doesn't change  |
| Delete  | Rename a column and hold the event, delete the column, release it | The column doesn't return |

If the delete case doesn't reproduce with a live event, try it with a stale page refresh.

The tests are first merged with Playwright's `test.fail()`, which keeps CI green while the bug exists. Each fix removes its own marks. If the rename or reorder case doesn't reproduce, stop and revisit this spec before writing the migration.

### Other tests

- **Database:** consecutive updates raise `updated_at`; a position-only change raises it; a supplied older or later time is ignored. The existing card tests still pass.
- **Store:** a stale column is ignored from a live event, a page refresh and a save response; a newer one is accepted; re-spacing keeps the new versions; a deleted column is not added back; a failed delete is forgotten.

## Release

Merging to `main` appears to deploy to production, and nothing in the repository applies migrations. The migration therefore goes out first:

1. Merge the migration pull request, which has no app changes.
2. The owner applies the migration to the Supabase dev project, then to production.
3. The owner checks that a column edit raises `updated_at` in production.
4. Merge the app fix.

The live app reads all column fields and ignores ones it doesn't know, so the migration is safe while the current version runs. If the app fix ran first, missing versions would be accepted and the board would behave as it does today.

To roll back, revert the app pull request. The database column can stay.

## Tickets

| #   | Ticket                                                           | Blocked by |
| --- | ---------------------------------------------------------------- | ---------- |
| 1   | Reproduce the bug with browser tests marked as expected failures | None       |
| 2   | Add `updated_at` to columns, with the shared trigger function    | 1          |
| 3   | Apply the migration to dev and production, and check it (owner)  | 2          |
| 4   | Ignore stale column data, including after a re-spacing           | 3          |
| 5   | Keep deleted columns deleted, if ticket 1 reproduces it          | 1          |

## Possible card gaps, for later

Neither has been reproduced:

- A deleted card may come back because of stale data.
- Re-spacing cards applies new positions without their new `updated_at`, so stale data may briefly shuffle them.
