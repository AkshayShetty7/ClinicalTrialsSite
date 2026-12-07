import { useCallback, useEffect, useId, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";

export interface ListboxNavItem {
  id: string;
  disabled?: boolean;
}

export function useListboxNavigation<T extends ListboxNavItem>({
  items,
  open,
  onOpen,
  onClose,
  onSelect,
  initialActiveId,
}: {
  items: readonly T[];
  open: boolean;
  onOpen?: () => void;
  onClose: () => void;
  onSelect: (item: T) => void;
  initialActiveId?: string | null;
}) {
  const baseId = useId();
  const listboxId = `${baseId}-listbox`;
  const [activeIndex, setActiveIndex] = useState<number>(-1);

  const getOptionId = useCallback(
    (index: number) => (index >= 0 && index < items.length ? `${baseId}-opt-${index}` : undefined),
    [baseId, items.length],
  );

  // Sync active index when opened or items change
  useEffect(() => {
    if (!open) {
      setActiveIndex(-1);
      return;
    }
    if (items.length === 0) {
      setActiveIndex(-1);
      return;
    }
    if (initialActiveId) {
      const idx = items.findIndex((it) => it.id === initialActiveId && !it.disabled);
      if (idx !== -1) {
        setActiveIndex(idx);
        return;
      }
    }
    const firstEnabled = items.findIndex((it) => !it.disabled);
    setActiveIndex(firstEnabled);
  }, [open, items, initialActiveId]);

  // Keep active option scrolled into view
  useEffect(() => {
    if (!open || activeIndex < 0) return;
    const optId = getOptionId(activeIndex);
    if (!optId) return;
    document.getElementById(optId)?.scrollIntoView({ block: "nearest" });
  }, [open, activeIndex, getOptionId]);

  const moveNext = useCallback(
    (start: number, step: 1 | -1) => {
      if (items.length === 0) return -1;
      let idx = start;
      for (let i = 0; i < items.length; i++) {
        idx = (idx + step + items.length) % items.length;
        if (!items[idx].disabled) return idx;
      }
      return -1;
    },
    [items],
  );

  const moveEdge = useCallback(
    (fromEnd: boolean) => {
      if (items.length === 0) return -1;
      if (!fromEnd) {
        return items.findIndex((it) => !it.disabled);
      }
      for (let i = items.length - 1; i >= 0; i--) {
        if (!items[i].disabled) return i;
      }
      return -1;
    },
    [items],
  );

  const handleKeyDown = useCallback(
    (e: ReactKeyboardEvent) => {
      if (!open) {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          if (onOpen) {
            e.preventDefault();
            onOpen();
          }
        }
        return;
      }

      switch (e.key) {
        case "ArrowDown": {
          e.preventDefault();
          setActiveIndex((prev) => moveNext(prev < 0 ? -1 : prev, 1));
          break;
        }
        case "ArrowUp": {
          e.preventDefault();
          setActiveIndex((prev) => moveNext(prev < 0 ? 0 : prev, -1));
          break;
        }
        case "Home": {
          e.preventDefault();
          setActiveIndex(moveEdge(false));
          break;
        }
        case "End": {
          e.preventDefault();
          setActiveIndex(moveEdge(true));
          break;
        }
        case "Enter": {
          if (activeIndex >= 0 && activeIndex < items.length && !items[activeIndex].disabled) {
            e.preventDefault();
            e.stopPropagation();
            onSelect(items[activeIndex]);
          }
          break;
        }
        case "Escape": {
          e.preventDefault();
          e.stopPropagation();
          onClose();
          break;
        }
      }
    },
    [open, onOpen, onClose, onSelect, activeIndex, items, moveNext, moveEdge],
  );

  return {
    listboxId,
    activeIndex,
    setActiveIndex,
    activeDescendantId: open ? getOptionId(activeIndex) : undefined,
    getOptionId,
    handleKeyDown,
  };
}