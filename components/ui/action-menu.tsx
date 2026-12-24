"use client";

import {
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type SyntheticEvent,
} from "react";
import { createPortal } from "react-dom";
import { nextEnabledIndex } from "@/lib/shared/menu";

export type MenuItem = {
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  danger?: boolean;
};

const TRIGGER_GAP = 4;
const VIEWPORT_MARGIN = 8;

function stop(event: SyntheticEvent) {
  event.stopPropagation();
}

// React events bubble through a portal to the component that rendered it, so
// without this a click in the menu would also act on, or start dragging,
// whatever the trigger sits in.
const contained = {
  onClick: stop,
  onDoubleClick: stop,
  onPointerDown: stop,
  onMouseDown: stop,
  onTouchStart: stop,
  onKeyDown: stop,
};

function clamp(value: number, size: number, viewport: number) {
  const max = viewport - VIEWPORT_MARGIN - size;
  return Math.max(VIEWPORT_MARGIN, Math.min(value, max));
}

// Below the trigger and aligned to its right edge, or above it when only that
// side has room.
function placeMenu(menu: HTMLElement, trigger: DOMRect) {
  const { clientWidth, clientHeight } = document.documentElement;
  const { offsetWidth, offsetHeight } = menu;
  const below = trigger.bottom + TRIGGER_GAP;
  const above = trigger.top - TRIGGER_GAP - offsetHeight;
  const flip =
    below + offsetHeight > clientHeight - VIEWPORT_MARGIN &&
    above >= VIEWPORT_MARGIN;

  menu.style.left = `${clamp(trigger.right - offsetWidth, offsetWidth, clientWidth)}px`;
  menu.style.top = `${clamp(flip ? above : below, offsetHeight, clientHeight)}px`;
}

// A button that opens a menu of actions. The trigger shows on hover of the
// nearest `group` ancestor, on focus, and always where there is no hover.
export function ActionMenu({
  label,
  items,
}: {
  label: string;
  items: MenuItem[];
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  function close() {
    setOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
  }

  useLayoutEffect(() => {
    const trigger = triggerRef.current;
    const menu = menuRef.current;
    if (!open || !trigger || !menu) return;

    const opened = trigger.getBoundingClientRect();
    placeMenu(menu, opened);
    menu
      .querySelector<HTMLElement>('[role="menuitem"]:enabled')
      ?.focus({ preventScroll: true });

    // The menu does not follow its trigger. Comparing places, and not closing
    // on every scroll event, ignores scrolling inside the menu and the late
    // event of a scroll that brought the trigger into view before it opened.
    function closeIfMoved() {
      const now = trigger!.getBoundingClientRect();
      if (
        Math.abs(now.top - opened.top) > 1 ||
        Math.abs(now.left - opened.left) > 1
      ) {
        setOpen(false);
        trigger!.focus({ preventScroll: true });
      }
    }

    window.addEventListener("scroll", closeIfMoved, true);
    window.addEventListener("resize", closeIfMoved);
    return () => {
      window.removeEventListener("scroll", closeIfMoved, true);
      window.removeEventListener("resize", closeIfMoved);
    };
  }, [open]);

  function handleMenuKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    event.stopPropagation();

    if (event.key === "Escape") {
      event.preventDefault();
      close();
      return;
    }
    if (event.key === "Tab") {
      // Focus is back on the trigger before the browser acts on the key, so Tab
      // continues from there.
      close();
      return;
    }

    const buttons = [
      ...event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]'),
    ];
    const current = buttons.findIndex((b) => b === document.activeElement);
    let next: number;
    switch (event.key) {
      case "ArrowDown":
        next = nextEnabledIndex(items, current, 1);
        break;
      case "ArrowUp":
        next = nextEnabledIndex(
          items,
          current === -1 ? items.length : current,
          -1,
        );
        break;
      case "Home":
        next = nextEnabledIndex(items, -1, 1);
        break;
      case "End":
        next = nextEnabledIndex(items, items.length, -1);
        break;
      default:
        return;
    }
    event.preventDefault();
    buttons[next]?.focus();
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        {...contained}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.stopPropagation();
          }
        }}
        onClick={(event) => {
          event.stopPropagation();
          setOpen(!open);
        }}
        className="shrink-0 rounded p-1 text-[var(--color-text-secondary)] opacity-0 transition-opacity hover:text-[var(--color-text-primary)] focus:opacity-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] group-hover:opacity-100 aria-expanded:opacity-100 [@media(hover:none)]:opacity-100"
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
          <circle cx="12" cy="12" r="1" />
          <circle cx="12" cy="5" r="1" />
          <circle cx="12" cy="19" r="1" />
        </svg>
      </button>

      {open &&
        createPortal(
          <div {...contained}>
            {/* The backdrop takes the wheel from whatever scrolls behind it. */}
            <div
              className="fixed inset-0 z-50"
              onClick={close}
              onWheel={close}
            />
            <div
              ref={menuRef}
              role="menu"
              aria-label={label}
              tabIndex={-1}
              onKeyDown={handleMenuKeyDown}
              className="fixed z-50 max-h-[calc(100dvh-1rem)] w-48 overflow-y-auto rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] py-1 shadow-lg focus:outline-none"
            >
              {items.map((item, index) => (
                <button
                  // Labels can repeat, and the items hold no state of their own
                  // that an index could mix up when the list changes.
                  key={index}
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  disabled={item.disabled}
                  onClick={() => {
                    // Focus goes back first, so that an action which moves it
                    // elsewhere has the last word.
                    close();
                    item.onSelect();
                  }}
                  className={`w-full break-words px-3 py-1.5 text-left text-xs transition-colors focus:bg-[var(--color-surface-raised)] focus:outline-none ${
                    item.disabled
                      ? "cursor-not-allowed text-[var(--color-text-secondary)] opacity-50"
                      : item.danger
                        ? "text-[var(--color-danger)] hover:bg-[var(--color-surface-raised)]"
                        : "text-[var(--color-text-primary)] hover:bg-[var(--color-surface-raised)]"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
