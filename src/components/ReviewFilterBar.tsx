"use client";

import React from "react";
import type { RowFilter } from "../hooks/useManualEntry";
import { useLanguage } from "../provider/LanguageContext";

interface ReviewFilterBarProps {
  counts: Record<RowFilter, number>;
  selected: RowFilter;
  onSelect: (value: RowFilter) => void;
  isLoading?: boolean;
}

const FILTERS = [
  { value: "all", text: "filterAll" },
  { value: "valid", text: "filterValid" },
  { value: "invalid", text: "filterInvalid" },
] as const;

export const ReviewFilterBar = React.memo(function ReviewFilterBar({
  counts,
  selected,
  onSelect,
  isLoading,
}: ReviewFilterBarProps) {
  const { say, write } = useLanguage();
  return (
    <div
      role="group"
      aria-label={say("filterLabel")}
      aria-busy={isLoading || undefined}
      style={{ display: "flex", gap: 2, padding: 2, borderRadius: 6, backgroundColor: "var(--ff-bg-hover)" }}
    >
      {FILTERS.map(({ value, text }) => {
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
            {say(text)}{" "}
            <span style={{ fontVariantNumeric: "tabular-nums", color: "var(--ff-text-muted)" }}>
              {isLoading ? "…" : write(counts[value])}
            </span>
          </button>
        );
      })}
    </div>
  );
});
