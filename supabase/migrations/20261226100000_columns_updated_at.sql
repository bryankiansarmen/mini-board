-- Columns get the same database-set updated_at as cards, so readers can tell
-- an older version of a column from a newer one. Existing rows all get the time
-- this runs.
alter table columns
  add column updated_at timestamptz not null default now();

-- Both tables share the function. The card trigger follows the rename.
alter function set_card_updated_at() rename to set_updated_at;

create trigger columns_set_updated_at
before update on columns
for each row
execute function set_updated_at();
