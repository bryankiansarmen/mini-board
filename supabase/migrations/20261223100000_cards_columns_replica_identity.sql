-- Realtime can only match a filtered DELETE when the old row carries the
-- filtered column (column_id, board_id), which requires full replica identity.
alter table cards replica identity full;
alter table columns replica identity full;
