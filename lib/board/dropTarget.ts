import {
  closestCenter,
  type CollisionDetection,
  type UniqueIdentifier,
} from "@dnd-kit/core";

type Rect = { left: number; top: number; right: number; bottom: number };

export type DropColumn = {
  // The id of the column's card list as a drop target.
  id: UniqueIdentifier;
  list: Rect;
};

const LIST_PREFIX = "column-drop-";

// The id of a column's card list as a drop target, distinct from the column's own.
export function listTargetId(columnId: UniqueIdentifier) {
  return `${LIST_PREFIX}${columnId}`;
}

// What a dragged card is over: a card, or a column's list for a drop at the end
// of that column. Centers cannot decide this, because a list has the same center
// as its middle card.
//   point - the pointer, or the center of the card when there is none
//   cards - every card on screen, the dragged one at the place it came from
export function cardDropTarget(
  point: { x: number; y: number },
  activeId: UniqueIdentifier,
  columns: DropColumn[],
  cards: { id: UniqueIdentifier; rect: Rect }[],
): UniqueIdentifier | null {
  // Columns stand side by side, so the nearest one is the nearest sideways.
  const distance = ({ list }: DropColumn) =>
    Math.max(list.left - point.x, point.x - list.right, 0);
  const column = columns.reduce<DropColumn | null>(
    (best, next) => (best && distance(best) <= distance(next) ? best : next),
    null,
  );
  if (!column) return null;

  const { list } = column;
  const inColumn = cards
    .filter(({ rect }) => {
      const center = (rect.left + rect.right) / 2;
      return center >= list.left && center <= list.right;
    })
    .sort((a, b) => a.rect.top - b.rect.top);

  const last = inColumn.at(-1);
  if (!last || point.y >= last.rect.bottom || point.y > list.bottom) {
    return column.id;
  }

  // Cards scrolled out above the list lie behind the header, so a point there
  // counts as the top of the list.
  const y = Math.max(point.y, list.top);
  const under = inColumn.find(({ rect }) => y >= rect.top && y < rect.bottom);
  if (under) return under.id;

  // Between cards. A card moving down its column lands after its target and any
  // other lands before it, so this picks the side that ends up in the gap.
  const above = inColumn.filter(({ rect }) => rect.bottom <= y);
  const movingDown = above.some(({ id }) => id === activeId);
  return (movingDown ? above.at(-1) : inColumn[above.length])?.id ?? column.id;
}

export const boardCollision: CollisionDetection = (args) => {
  const { active, collisionRect, droppableContainers, droppableRects } = args;
  const ids = new Set(droppableContainers.map(({ id }) => id));
  // A column is being dragged.
  if (ids.has(listTargetId(active.id))) return closestCenter(args);

  const columns: DropColumn[] = [];
  const cards: { id: UniqueIdentifier; rect: Rect }[] = [];
  for (const id of ids) {
    const rect = droppableRects.get(id);
    if (!rect) continue;
    if (String(id).startsWith(LIST_PREFIX)) columns.push({ id, list: rect });
    else if (!ids.has(listTargetId(id))) cards.push({ id, rect });
  }

  const point = args.pointerCoordinates ?? {
    x: collisionRect.left + collisionRect.width / 2,
    y: collisionRect.top + collisionRect.height / 2,
  };
  const target = cardDropTarget(point, active.id, columns, cards);
  return target === null ? [] : [{ id: target }];
};
