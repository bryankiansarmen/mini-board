"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from "react";
import { unstable_rethrow, useRouter } from "next/navigation";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  horizontalListSortingStrategy,
  sortableKeyboardCoordinates,
} from "@dnd-kit/sortable";
import { Column } from "@/components/board/column";
import { DragReadyArea } from "@/components/board/drag-ready-area";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { CardDetailModal } from "@/components/board/card-detail-modal";
import { ActivityFeed } from "@/components/board/activity-feed";
import { ConnectionBanner } from "@/components/board/connection-banner";
import { deleteColumn } from "@/lib/columns/actions";
import {
  calculatePositionAt,
  neighborColumnMove,
} from "@/lib/columns/position";
import { SAVE_FAILED } from "@/lib/shared/messages";
import { todayIso } from "@/lib/cards/dates";
import {
  EMPTY_FILTER,
  clearFormerAssignees,
  filterCards,
  isFilterActive,
  type CardFilter as Filter,
} from "@/lib/cards/filter";
import { computeCardMove, neighborMove } from "@/lib/cards/position";
import { LIST_PREFIX, boardCollision } from "@/lib/board/dropTarget";
import { useBoardMoves } from "@/lib/board/useBoardMoves";
import { useBoardRealtime } from "@/lib/realtime/useBoardRealtime";
import { useBoardPresence } from "@/lib/realtime/useBoardPresence";
import { BoardToolbar } from "@/components/board/board-toolbar";
import { CardFilter } from "@/components/board/card-filter";
import { CreateColumnForm } from "@/components/board/create-column-form";
import { useBoardStore } from "@/lib/store/board";
import type {
  CardBadges,
  ColumnRow,
  CardRow,
  MemberListItem,
  ActivityLogRow,
} from "@/types";

function groupByColumn(cards: CardRow[]) {
  const groups: Record<string, CardRow[]> = {};
  for (const card of cards) {
    (groups[card.column_id] ??= []).push(card);
  }
  return groups;
}

export function BoardView({
  boardId,
  columns: initialColumns,
  cards: initialCards,
  badgesByCard,
  members,
  activities: initialActivities,
  currentUserId,
  currentUserEmail,
}: {
  boardId: string;
  columns: ColumnRow[];
  cards: CardRow[];
  badgesByCard: Record<string, CardBadges>;
  members: MemberListItem[];
  activities: ActivityLogRow[];
  currentUserId: string;
  currentUserEmail: string;
}) {
  const router = useRouter();
  // Local state for optimistic column reordering. The server render (from
  // props) is the source of truth after any mutation, so when the props
  // change we resync during render (the React-recommended pattern, no effect).
  const [columns, setColumns] = useState(initialColumns);
  const [prevInitial, setPrevInitial] = useState<ColumnRow[] | null>(null);
  const [pendingDelete, setPendingDelete] = useState<ColumnRow | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [isDeleting, startDelete] = useTransition();

  // Cards are render state initialized from the server props and resynced
  // during render, the same sanctioned pattern as columns above, so the
  // first paint (including the server-rendered HTML) always shows the board's
  // cards. The Zustand store stays as the optimistic-move engine only: the
  // render path does NOT subscribe to its cards slice, because a render-phase
  // store write would notify subscribers and trip React's "Cannot update a
  // component while rendering a different component" error. Moves read and
  // write the store via getState() and mirror the result back into this
  // local state.
  const [cards, setCards] = useState(initialCards);
  const [prevCards, setPrevCards] = useState<CardRow[] | null>(null);
  const hydrateCards = useBoardStore((state) => state.hydrateCards);
  const hydrateColumns = useBoardStore((state) => state.hydrateColumns);

  // A null sentinel (not useState(initialCards)) guarantees the first render
  // always resyncs: the previous value starts null, so the comparison fires on
  // mount and again whenever the server props actually change.
  // What is shown is the store's list, not the props: a card whose move is still
  // being saved stays where the user put it.
  if (initialCards !== prevCards) {
    setPrevCards(initialCards);
    hydrateCards(initialCards);
    setCards(useBoardStore.getState().cards);
  }

  if (initialColumns !== prevInitial) {
    setPrevInitial(initialColumns);
    // Keep the store's columns slice in sync during the render-time resync so
    // Realtime reconciliation always starts from the server's column set.
    hydrateColumns(initialColumns);
    setColumns(useBoardStore.getState().columns);
  }

  // The card being dragged, for the DragOverlay ghost.
  const [activeCard, setActiveCard] = useState<CardRow | null>(null);

  // The card whose detail modal is open. Rendered conditionally, so the modal
  // remounts on every open and shows fresh server props.
  const [detailCardId, setDetailCardId] = useState<string | null>(null);
  const detailCard = detailCardId
    ? (cards.find((card) => card.id === detailCardId) ?? null)
    : null;

  // Existing labels across the board, used as suggestions when adding a new
  // label in the card detail modal.
  const labelSuggestions = useMemo(() => {
    const seen = new Set<string>();
    for (const card of cards) {
      for (const label of card.labels ?? []) {
        seen.add(label);
      }
    }
    return [...seen].sort();
  }, [cards]);

  // Non-blocking toast. Each message is a new object, so repeating one restarts
  // its timer.
  const [toast, setToast] = useState<{ message: string } | null>(null);

  // Activity feed toggle (right sidebar).
  const [showActivity, setShowActivity] = useState(false);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast]);

  function showToast(message: string) {
    setToast({ message });
  }

  // Cards this user is deleting, so that only other people's deletes are
  // announced.
  const [ownCardDeletes, setOwnCardDeletes] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  function markDeleting(cardIds: string[], deleting: boolean) {
    setOwnCardDeletes((current) => {
      const next = new Set(current);
      for (const id of cardIds) {
        if (deleting) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  function handleDeletingCard(cardId: string, deleting: boolean) {
    markDeleting([cardId], deleting);
    const { beginDelete, cancelDelete } = useBoardStore.getState();
    if (deleting) beginDelete(cardId);
    else cancelDelete(cardId);
  }

  // The open card can be deleted from under the modal, directly or along with
  // its column.
  if (detailCardId && !detailCard) {
    setDetailCardId(null);
    if (!ownCardDeletes.has(detailCardId)) {
      showToast("This card was deleted.");
    }
  }

  const [filter, setFilter] = useState<Filter>(EMPTY_FILTER);

  // Cards being renamed in place. They stay on the board whatever the filter
  // says, because hiding one would throw away what is typed in it.
  const [renamingIds, setRenamingIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const handleRenamingCard = useCallback(
    (cardId: string, renaming: boolean) => {
      setRenamingIds((current) => {
        const next = new Set(current);
        if (renaming) next.add(cardId);
        else next.delete(cardId);
        return next;
      });
    },
    [],
  );

  const memberIds = new Set([
    currentUserId,
    ...members.map((member) => member.user_id),
  ]);
  // Someone who leaves also leaves the assignee options, so filtering by them
  // stops.
  const appliedFilter =
    filter.assignee === null ||
    filter.assignee === "unassigned" ||
    memberIds.has(filter.assignee)
      ? filter
      : { ...filter, assignee: null };
  const filterActive = isFilterActive(appliedFilter);
  const matchingIds = new Set(
    filterCards(
      clearFormerAssignees(cards, memberIds),
      appliedFilter,
      todayIso(),
    ).map((card) => card.id),
  );
  const visibleCards = cards.filter(
    (card) => matchingIds.has(card.id) || renamingIds.has(card.id),
  );

  // Only what the columns show is filtered. Moves and deletes act on all cards.
  const cardsByColumn = groupByColumn(cards);
  const visibleByColumn = groupByColumn(visibleCards);

  const columnIds = columns.map((c) => c.id);
  // From the columns on screen, because a card can arrive before its column.
  const dropTargetIds = columnIds.flatMap((id) => [
    id,
    `${LIST_PREFIX}${id}`,
    ...(visibleByColumn[id] ?? []).map((card) => card.id),
  ]);

  const { moveCardTo, moveColumnTo } = useBoardMoves({
    boardId,
    onCardsChange: setCards,
    onColumnsChange: setColumns,
    onError: showToast,
  });

  const refetchBoard = useCallback(() => router.refresh(), [router]);

  // The member list is as old as the board's last load, so a comment author
  // missing from it may only have joined since. Asked once for each of them: the
  // answer for somebody who left stays the same however often a card is opened.
  const askedAuthors = useRef(new Set<string>());
  const handleUnknownAuthors = useCallback(
    (authorIds: string[]) => {
      const asked = askedAuthors.current;
      if (authorIds.every((id) => asked.has(id))) return;
      for (const id of authorIds) asked.add(id);
      router.refresh();
    },
    [router],
  );

  // Board-scoped Realtime subscription: reconciles cards/columns events into
  // the store and mirrors the result into this local render state. The status
  // is also exposed as a data attribute so E2E tests can wait for a live
  // subscription before asserting two-context sync.
  const realtimeStatus = useBoardRealtime({
    boardId,
    columnIds,
    onCardsChange: setCards,
    onColumnsChange: setColumns,
    onSubscribed: refetchBoard,
  });

  // Board-scoped presence tracking via Broadcast channel. Shows which users
  // are currently viewing the board as a stacked avatar list.
  const presenceList = useBoardPresence({
    boardId,
    currentUserId,
    currentUserEmail,
  });

  // distance: 5 keeps a click on a card, and a double-click on a column header,
  // working while still starting a drag once the mouse actually moves.
  // TouchSensor uses a 250ms long-press so dragging doesn't fight vertical
  // scroll on mobile. The mouse has its own sensor because a pointer sensor
  // also reacts to touch, where any short swipe would start a drag.
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, {
      activationConstraint: {
        delay: 250,
        tolerance: 5,
      },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  function handleDragStart(event: DragStartEvent) {
    const card = cards.find((c) => c.id === event.active.id);
    if (card) setActiveCard(card);
  }

  function handleDragCancel() {
    setActiveCard(null);
  }

  function handleDragEnd(event: DragEndEvent) {
    setActiveCard(null);
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    const isColumn = columns.some((c) => c.id === active.id);
    if (isColumn) {
      handleColumnDragEnd(event);
      return;
    }

    handleCardDragEnd(event);
  }

  function handleCardDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over) return;

    const overId = String(over.id);
    const { cards, columns } = useBoardStore.getState();

    // Resolve the drop target. `over` can be a card, a column's card-drop
    // droppable (`column-drop-<id>`), or the column sortable itself.
    let targetColumnId: string | null = null;
    let overCardId: string | null = null;

    if (overId.startsWith("column-drop-")) {
      targetColumnId = overId.replace("column-drop-", "");
    } else {
      const overCard = cards.find((c) => c.id === overId);
      if (overCard) {
        targetColumnId = overCard.column_id;
        overCardId = overCard.id;
      } else if (columns.some((c) => c.id === overId)) {
        targetColumnId = overId;
      }
    }

    if (!targetColumnId) return;

    // Below its last card, a drop goes to the end of the column. For the last
    // card on screen that would only pass cards the filter hides, a change
    // nobody could see.
    const lastVisible = visibleByColumn[targetColumnId]?.at(-1);
    if (!overCardId && lastVisible?.id === active.id) return;

    const cardId = String(active.id);
    const columnId = targetColumnId;
    void moveCardTo(cardId, (cards) =>
      computeCardMove(cards, cardId, columnId, overCardId),
    );
  }

  function handleColumnDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    const { cards } = useBoardStore.getState();

    // `over` may resolve to the column-drop droppable inside a column or even
    // a card; map it back to the owning column so column drags always target a
    // column id.
    let overColumnId: string;
    const overId = String(over.id);
    if (overId.startsWith("column-drop-")) {
      overColumnId = overId.replace("column-drop-", "");
    } else {
      const overCard = cards.find((c) => c.id === overId);
      if (overCard) {
        overColumnId = overCard.column_id;
      } else {
        overColumnId = overId;
      }
    }

    const columnId = String(active.id);
    void moveColumnTo((columns) => {
      const oldIndex = columns.findIndex((c) => c.id === columnId);
      const newIndex = columns.findIndex((c) => c.id === overColumnId);
      if (oldIndex === -1 || newIndex === -1 || newIndex === oldIndex) {
        return null;
      }
      const reordered = arrayMove(columns, oldIndex, newIndex);
      return { columnId, position: calculatePositionAt(reordered, newIndex) };
    });
  }

  // Set while a card chosen in its menu is on the way to another column. It is
  // drawn anew there, which drops the focus its menu had.
  const refocusMoved = useRef<{ cardId: string; columnId: string } | null>(
    null,
  );
  useEffect(() => {
    const moved = refocusMoved.current;
    const card = moved && cards.find((c) => c.id === moved.cardId);
    if (!card || card.column_id !== moved.columnId) return;
    refocusMoved.current = null;
    // Unless the user has moved on in the meantime.
    if (document.activeElement !== document.body) return;
    document
      .querySelector<HTMLElement>(
        `[data-card-id="${moved.cardId}"] [aria-haspopup="menu"]`,
      )
      ?.focus();
  }, [cards]);

  function handleMoveCard(cardId: string, targetColumnId: string) {
    void moveCardTo(cardId, (cards) => {
      const card = cards.find((c) => c.id === cardId);
      if (!card || card.column_id === targetColumnId) return null;

      refocusMoved.current = { cardId, columnId: targetColumnId };
      const targetCards = cards.filter((c) => c.column_id === targetColumnId);
      return {
        columnId: targetColumnId,
        position: calculatePositionAt(targetCards, targetCards.length),
      };
    });
  }

  function handleReorderCard(cardId: string, direction: "up" | "down") {
    void moveCardTo(cardId, (cards) => neighborMove(cards, cardId, direction));
  }

  function handleMoveColumn(columnId: string, direction: "left" | "right") {
    void moveColumnTo((columns) =>
      neighborColumnMove(columns, columnId, direction),
    );
  }

  const pendingDeleteCount = pendingDelete
    ? (cardsByColumn[pendingDelete.id]?.length ?? 0)
    : 0;

  function confirmDelete() {
    if (!pendingDelete) return;

    setDeleteError(null);
    const cardIds = (cardsByColumn[pendingDelete.id] ?? []).map((c) => c.id);
    markDeleting(cardIds, true);
    const { beginDelete, cancelDelete } = useBoardStore.getState();
    beginDelete(pendingDelete.id);
    startDelete(async () => {
      let failure: string | undefined;
      try {
        failure = (await deleteColumn(pendingDelete.id)).error;
      } catch (error) {
        unstable_rethrow(error);
        failure = SAVE_FAILED;
      }
      if (failure) {
        markDeleting(cardIds, false);
        cancelDelete(pendingDelete.id);
        setDeleteError(failure);
        return;
      }
      setPendingDelete(null);
    });
  }

  return (
    <>
      <DndContext
        id="board-drag"
        sensors={sensors}
        collisionDetection={boardCollision}
        onDragStart={handleDragStart}
        onDragCancel={handleDragCancel}
        onDragEnd={handleDragEnd}
      >
        <BoardToolbar
          presenceList={presenceList}
          showActivity={showActivity}
          onToggleActivity={() => setShowActivity(!showActivity)}
        >
          <CardFilter
            filter={appliedFilter}
            members={members}
            currentUserId={currentUserId}
            shownCount={visibleCards.length}
            totalCount={cards.length}
            onChange={setFilter}
          />
        </BoardToolbar>

        <SortableContext
          items={columnIds}
          strategy={horizontalListSortingStrategy}
        >
          <DragReadyArea
            targetIds={dropTargetIds}
            data-realtime={realtimeStatus}
            className="flex min-h-0 flex-1 items-start gap-4 overflow-x-auto overflow-y-hidden px-4 pb-4 pt-1 sm:px-6"
          >
            {columns.map((column, idx) => (
              <Column
                key={column.id}
                column={column}
                columns={columns}
                isFirst={idx === 0}
                isLast={idx === columns.length - 1}
                cards={visibleByColumn[column.id] ?? []}
                totalCards={cardsByColumn[column.id]?.length ?? 0}
                filterActive={filterActive}
                badgesByCard={badgesByCard}
                members={members}
                onRequestDelete={() => setPendingDelete(column)}
                onOpenDetail={setDetailCardId}
                onDeletingCard={handleDeletingCard}
                onRenamingCard={handleRenamingCard}
                onMoveCard={handleMoveCard}
                onReorderCard={handleReorderCard}
                onMoveColumnLeft={() => handleMoveColumn(column.id, "left")}
                onMoveColumnRight={() => handleMoveColumn(column.id, "right")}
              />
            ))}

            <div className="w-64 shrink-0 space-y-3 rounded-lg border-2 border-dashed border-[var(--color-border)] p-3">
              {columns.length === 0 && (
                <p className="text-sm text-[var(--color-text-secondary)]">
                  No columns yet. Add your first one.
                </p>
              )}
              <CreateColumnForm boardId={boardId} />
            </div>
          </DragReadyArea>
        </SortableContext>

        <DragOverlay>
          {activeCard && (
            <div className="w-72 cursor-grabbing rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] p-2.5 pr-8 shadow-xl">
              <p className="text-sm text-[var(--color-text-primary)]">
                {activeCard.title}
              </p>
            </div>
          )}
        </DragOverlay>
      </DndContext>

      {/* Activity feed sidebar */}
      {showActivity && (
        <div
          id="activity-feed-panel"
          role="complementary"
          aria-label="Activity feed"
          className="fixed inset-y-0 right-0 z-40 w-80 border-l border-[var(--color-border)] bg-[var(--color-surface)] shadow-xl"
        >
          <div className="absolute left-2 top-2">
            <button
              type="button"
              onClick={() => setShowActivity(false)}
              className="rounded p-1 text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
              aria-label="Close activity feed"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M18 6 6 18" />
                <path d="m6 6 12 12" />
              </svg>
            </button>
          </div>
          <div className="h-full pt-8">
            <ActivityFeed
              boardId={boardId}
              activities={initialActivities}
              members={members}
            />
          </div>
        </div>
      )}

      {toast && (
        <div
          role="alert"
          // Above the notice that a refresh failed, until there is room beside it.
          className="fixed bottom-20 right-4 z-50 xl:bottom-4 max-w-sm rounded-lg border border-[var(--color-danger)] bg-[var(--color-surface)] px-4 py-3 text-sm text-[var(--color-danger)] shadow-xl"
        >
          {toast.message}
        </div>
      )}

      <ConnectionBanner status={realtimeStatus} />

      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete column?"
        confirmLabel="Delete column"
        pendingLabel="Deleting…"
        pending={isDeleting}
        error={deleteError}
        onCancel={() => {
          setPendingDelete(null);
          setDeleteError(null);
        }}
        onConfirm={confirmDelete}
      >
        Are you sure you want to delete{" "}
        <span className="font-medium text-[var(--color-text-primary)]">
          {pendingDelete?.title}
        </span>
        ?
        {pendingDeleteCount > 0 && (
          <span className="mt-1 block text-[var(--color-danger)]">
            This will also delete {pendingDeleteCount} card
            {pendingDeleteCount !== 1 ? "s" : ""} inside it.
          </span>
        )}
        <span className="mt-1 block">This action cannot be undone.</span>
      </ConfirmDialog>

      {detailCard && (
        <CardDetailModal
          card={detailCard}
          members={members}
          labelSuggestions={labelSuggestions}
          currentUserId={currentUserId}
          onUnknownAuthors={handleUnknownAuthors}
          onClose={() => setDetailCardId(null)}
        />
      )}
    </>
  );
}
