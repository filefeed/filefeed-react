"use client";

import React from "react";
import type { RowFilter } from "../hooks/useManualEntry";

interface ReviewFilterBarProps {
  counts: Record<RowFilter, number>;
  selected: RowFilter;
  onSelect: (value: RowFilter) => void;
  isLoading?: boolean;
}

const FILTERS: { value: RowFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "valid", label: "Valid" },
  { value: "invalid", label: "With errors" },
];

export const ReviewFilterBar = React.memo(function ReviewFilterBar({
  counts,
  selected,
  onSelect,
  isLoading,
}: ReviewFilterBarProps) {
  return (
    <div
      role="group"
      aria-label="Filter rows"
      aria-busy={isLoading || undefined}
      style={{ display: "flex", gap: 2, padding: 2, borderRadius: 6, backgroundColor: "var(--ff-bg-hover)" }}
    >
      {FILTERS.map(({ value, label }) => {
        const active = value === selected;
        return (
          <button
            key={value}
            type="button"
            aria-pressed={active}
            onClick={() => onSelect(value)}
            style={{
              padding: "4px 10px",
              border: "none",
              borderRadius: 4,
              fontSize: 12.5,
              fontWeight: 500,
              whiteSpace: "nowrap",
              cursor: "pointer",
              color: active ? "var(--ff-text)" : "var(--ff-text-secondary)",
              backgroundColor: active ? "var(--ff-bg)" : "transparent",
            }}
          >
            {label}{" "}
            <span style={{ fontVariantNumeric: "tabular-nums", color: "var(--ff-text-muted)" }}>
              {isLoading ? "…" : counts[value].toLocaleString("en-US")}
            </span>
          </button>
        );
      })}
    </div>
  );
});
