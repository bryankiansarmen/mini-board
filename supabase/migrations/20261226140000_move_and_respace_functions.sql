-- Moves and re-spacings of cards and columns. A position only means something
-- next to the positions it was worked out from, so a move names the rows it goes
-- between, and its position is worked out here, under a lock.
--
-- The lock is the board's row, for cards as well as columns. A card can move
-- between two columns, and one lock for both can't deadlock. "No key update"
-- still lets others add columns and cards meanwhile.
--
-- Everything runs with the caller's rights. Locking a row needs permission to
-- update it, so someone who may only read a board is stopped at the first step.
-- The search path includes public because the policies call is_workspace_member,
-- which looks up its tables by unqualified name.
--
-- A plain update doesn't take the board's lock. The rows of the list are locked
-- too, before their positions are read, so a plain update to one of them is
-- either seen or waits. A card that a plain update brings in after that isn't
-- locked, so another plain update that moves it within the list can still be lost.

-- How many rows of a list come before one put right after `after_id`, or else
-- right before `before_id`. Null stands for an end of the list. If neither is
-- there any more it goes to the end, or to the start if that is where it was put.
create function place_in_list(others uuid[], after_id uuid, before_id uuid)
returns integer
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    array_position(others, after_id),
    array_position(others, before_id) - 1,
    case when after_id is null and before_id is not null then 0 end,
    cardinality(others)
  );
$$;

-- A position between two others, where null stands for an end of the list. Null
-- when there is no room, which includes a sum too large or a half too small for a
-- float.
create function position_between(previous float, next float)
returns float
language plpgsql
immutable
set search_path = ''
as $$
declare
  target float;
begin
  target := case
    when previous is null and next is null then 0
    when previous is null then next - 1
    when next is null then previous + 1
    else (previous + next) / 2
  end;
  if target > coalesce(previous, '-infinity')
    and target < coalesce(next, 'infinity')
  then
    return target;
  end if;
  return null;
exception
  when numeric_value_out_of_range then
    return null;
end;
$$;

-- Puts a card in a column, between two others. Returns every card it wrote: the
-- moved one, or the whole column when there was no room left between the two.
create function move_card(
  moved_id uuid,
  target_column_id uuid,
  after_id uuid,
  before_id uuid
)
returns setof cards
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  locked_board_id uuid;
  current_board_id uuid;
  others uuid[];
  slot integer;
  previous float;
  next float;
  target float;
begin
  select boards.id into locked_board_id
  from boards
  join columns on columns.board_id = boards.id
  where columns.id = target_column_id
  for no key update of boards;
  if not found then
    raise exception 'Target column not found.';
  end if;

  -- Before any card, in the same order as deleting the column locks them.
  perform 1 from columns where id = target_column_id for key share;
  if not found then
    raise exception 'Target column not found.';
  end if;

  perform 1 from cards
  where column_id = target_column_id or id = moved_id
  order by id
  for no key update;

  select columns.board_id into current_board_id
  from cards
  join columns on columns.id = cards.column_id
  where cards.id = moved_id;
  if not found then
    raise exception 'Card not found.';
  end if;
  if current_board_id <> locked_board_id then
    raise exception 'Cannot move a card across boards.';
  end if;

  select coalesce(array_agg(id order by position, id), '{}') into others
  from cards
  where column_id = target_column_id and id <> moved_id;

  slot := place_in_list(others, after_id, before_id);

  select position into previous from cards where id = others[slot];
  select position into next from cards where id = others[slot + 1];
  target := position_between(previous, next);

  if target is not null then
    return query
    update cards
    set column_id = target_column_id, position = target
    where id = moved_id
    returning *;
  else
    return query
    update cards
    set column_id = target_column_id, position = ordered.place - 1
    from unnest(others[:slot] || moved_id || others[slot + 1:])
      with ordinality as ordered (id, place)
    where cards.id = ordered.id
      -- A plain update may have taken out a card that came in after the lock.
      and (cards.id = moved_id or cards.column_id = target_column_id)
    returning cards.*;
  end if;
end;
$$;

-- Puts a column between two others on its board, by the same rules as a card.
create function move_column(moved_id uuid, after_id uuid, before_id uuid)
returns setof columns
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  locked_board_id uuid;
  others uuid[];
  slot integer;
  previous float;
  next float;
  target float;
begin
  select boards.id into locked_board_id
  from boards
  join columns on columns.board_id = boards.id
  where columns.id = moved_id
  for no key update of boards;
  if not found then
    raise exception 'Column not found.';
  end if;

  perform 1 from columns
  where board_id = locked_board_id
  order by id
  for no key update;

  perform 1 from columns where id = moved_id;
  if not found then
    raise exception 'Column not found.';
  end if;

  select coalesce(array_agg(id order by position, id), '{}') into others
  from columns
  where board_id = locked_board_id and id <> moved_id;

  slot := place_in_list(others, after_id, before_id);

  select position into previous from columns where id = others[slot];
  select position into next from columns where id = others[slot + 1];
  target := position_between(previous, next);

  if target is not null then
    return query
    update columns
    set position = target
    where id = moved_id
    returning *;
  else
    return query
    update columns
    set position = ordered.place - 1
    from unnest(others[:slot] || moved_id || others[slot + 1:])
      with ordinality as ordered (id, place)
    where columns.id = ordered.id
    returning columns.*;
  end if;
end;
$$;

-- Gives a column's cards the positions 0, 1, 2 and so on, in the order they are
-- in. Returns all of them, in that order. Cards that already have the right
-- position aren't written, so asking twice changes nothing.
create function respace_cards(target_column_id uuid)
returns setof cards
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  perform 1
  from boards
  join columns on columns.board_id = boards.id
  where columns.id = target_column_id
  for no key update of boards;
  if not found then
    raise exception 'Column not found.';
  end if;

  -- Before any card, in the same order as deleting the column locks them.
  perform 1 from columns where id = target_column_id for key share;
  if not found then
    raise exception 'Column not found.';
  end if;

  perform 1 from cards
  where column_id = target_column_id
  order by id
  for no key update;

  update cards
  set position = ordered.place
  from (
    select id, row_number() over (order by position, id) - 1 as place
    from cards
    where column_id = target_column_id
  ) as ordered
  where cards.id = ordered.id
    -- A plain update may have taken out a card that came in after the lock.
    and cards.column_id = target_column_id
    and cards.position <> ordered.place;

  return query
  select * from cards
  where column_id = target_column_id
  order by position, id;
end;
$$;

-- Re-spaces a board's columns, by the same rules as a column's cards.
create function respace_columns(target_board_id uuid)
returns setof columns
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  perform 1 from boards where id = target_board_id for no key update;
  if not found then
    raise exception 'Board not found.';
  end if;

  perform 1 from columns
  where board_id = target_board_id
  order by id
  for no key update;

  update columns
  set position = ordered.place
  from (
    select id, row_number() over (order by position, id) - 1 as place
    from columns
    where board_id = target_board_id
  ) as ordered
  where columns.id = ordered.id
    and columns.position <> ordered.place;

  return query
  select * from columns
  where board_id = target_board_id
  order by position, id;
end;
$$;

-- Only signed-in people can call these. Postgres lets everyone by default, and
-- a hosted project may grant the API roles access by default as well.
revoke execute on function
  place_in_list(uuid[], uuid, uuid),
  position_between(float, float),
  move_card(uuid, uuid, uuid, uuid),
  move_column(uuid, uuid, uuid),
  respace_cards(uuid),
  respace_columns(uuid)
from public, anon, service_role;

grant execute on function
  place_in_list(uuid[], uuid, uuid),
  position_between(float, float),
  move_card(uuid, uuid, uuid, uuid),
  move_column(uuid, uuid, uuid),
  respace_cards(uuid),
  respace_columns(uuid)
to authenticated;
