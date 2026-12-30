import { useCallback, useEffect, useState } from "react";
import { LAYOUT } from "../constants";

const HEADER_HEIGHT = 40;
const ROW_BORDER = 1;
const MIN_ROWS = 5;
const MAX_ROWS = 50;

export function useDynamicRowCount() {
  const [container, setContainer] = useState<HTMLElement | null>(null);
  const [maxRows, setMaxRows] = useState(12);

  const setContainerRef = useCallback((el: HTMLElement | null) => {
    setContainer(el);
  }, []);

  useEffect(() => {
    if (!container) return;

    const calculate = () => {
      const containerHeight = container.clientHeight;
      const rowHeight = LAYOUT.MANUAL_ROW_HEIGHT + ROW_BORDER;
      const availableHeight = containerHeight - HEADER_HEIGHT;
      const calculatedRows = Math.floor(availableHeight / rowHeight);
      const newMaxRows = Math.max(MIN_ROWS, Math.min(MAX_ROWS, calculatedRows));
      setMaxRows(newMaxRows);
    };

    calculate();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(calculate);
    ro.observe(container);
    return () => ro.disconnect();
  }, [container]);

  return { setContainerRef, maxRows } as const;
}
