-- Readers order card data by updated_at, so the database sets it: a time from
-- an app server says nothing about which of two writes committed last.
-- The row is locked when this runs, so old holds the previous commit. The 1 ms
-- floor keeps consecutive times distinct at JavaScript's precision even when
-- the clock has not moved that far or has stepped back.
create or replace function set_card_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := greatest(
    clock_timestamp(),
    old.updated_at + interval '1 millisecond'
  );
  return new;
end;
$$;

create trigger cards_set_updated_at
before update on cards
for each row
execute function set_card_updated_at();
