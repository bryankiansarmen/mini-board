"use client";

import { createContext, useContext, type ComponentProps } from "react";
import { useDndContext, type UniqueIdentifier } from "@dnd-kit/core";

const DragReady = createContext(false);

// Whether every drop target on the board is registered. dnd-kit attaches the
// drag listeners in one render and registers the drop targets in a later one. A
// drag that ends in between is over nothing, and its move would be lost.
export function useDragReady() {
  return useContext(DragReady);
}

// The part of the board that holds everything draggable. The data attribute
// lets browser tests wait until a drag can start.
export function DragReadyArea({
  targetIds,
  children,
  ...props
}: ComponentProps<"div"> & { targetIds: UniqueIdentifier[] }) {
  const { droppableContainers } = useDndContext();
  const ready = targetIds.every((id) => droppableContainers.has(id));

  return (
    <div {...props} data-drag-ready={ready}>
      <DragReady.Provider value={ready}>{children}</DragReady.Provider>
    </div>
  );
}
