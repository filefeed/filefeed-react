"use client";

import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Button, Group, NativeSelect, Text, TextInput } from "@mantine/core";
import { useStore } from "zustand";
import type { StoreApi } from "zustand/vanilla";
import { rowReplacer } from "../stores/workbookStore";
import type { WorkbookStore } from "../stores/workbookStore";
import type { FieldConfig } from "../types";
import { countReplacements } from "../utils/findReplace";
import type { FindReplaceRequest } from "../utils/findReplace";
import { Notice } from "./Notice";
import { focusWithin } from "./SourcePicker";

interface Form extends Pick<FindReplaceRequest, "find" | "replaceWith" | "match"> {
  /** ALL_COLUMNS, or the value of one column. */
  column: string;
}

const ALL_COLUMNS = "all";
/** Keeps a field with the key "all" apart from all columns. */
const columnValue = (field: FieldConfig): string => `field:${field.key}`;

const MATCHES: { value: Form["match"]; label: string }[] = [
  { value: "cell", label: "Whole cell" },
  { value: "part", label: "Part of the cell" },
];

const INPUT = { size: "xs", radius: 6, classNames: { input: "ff-input" } } as const;

const count = (n: number, one: string): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : `${one}s`}`;

const toRequest = ({ column, ...rest }: Form, columns: FieldConfig[]): FindReplaceRequest => ({
  ...rest,
  fieldKeys: columns.filter((f) => column === ALL_COLUMNS || columnValue(f) === column).map((f) => f.key),
});

export interface FindReplacePanelProps {
  store: StoreApi<WorkbookStore>;
  /** The columns that the review shows. */
  columns: FieldConfig[];
  /** True while the rows are processed or submitted. */
  disabled: boolean;
  onClose: () => void;
}

/** Changes a value in every row of the import at once, also in rows the filter hides. */
export function FindReplacePanel({ store, columns, disabled, onClose }: FindReplacePanelProps) {
  const rows = useStore(store, (s) => s.processedData);
  const replaceInRows = useStore(store, (s) => s.replaceInRows);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const findRef = useRef<HTMLInputElement | null>(null);
  const [form, setForm] = useState<Form>({ find: "", column: ALL_COLUMNS, match: "cell", replaceWith: "" });
  const [changedCells, setChangedCells] = useState<number | null>(null);

  // Counting in a large file must not hold up the typing.
  const countedForm = useDeferredValue(form);
  const total = useMemo(
    () => countReplacements(rows, rowReplacer(store.getState(), toRequest(countedForm, columns))),
    [rows, store, countedForm, columns]
  );
  const isCounted = countedForm === form;

  useEffect(() => focusWithin(findRef.current), []);

  const change = (part: Partial<Form>) => {
    setForm((f) => ({ ...f, ...part }));
    setChangedCells(null);
  };

  return (
    <div
      ref={panelRef}
      role="group"
      aria-label="Find and replace"
      tabIndex={-1}
      className="ff-find"
      data-ff-part="find-replace"
      onKeyDown={(e) => {
        // A form of the host around the importer must not be sent.
        if (e.key === "Enter" && e.target instanceof HTMLInputElement) e.preventDefault();
        if (e.key !== "Escape" || e.defaultPrevented) return;
        // Only the panel closes, not a dialog of the host around it.
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
    >
      {changedCells !== null ? (
        <Notice
          notice={{ kind: "success", message: `${count(changedCells, "cell")} changed.` }}
          onClose={() => setChangedCells(null)}
        />
      ) : null}
      <div className="ff-find-fields">
        <TextInput
          {...INPUT}
          ref={findRef}
          label="Find"
          autoComplete="off"
          value={form.find}
          onChange={(e) => change({ find: e.currentTarget.value })}
        />
        <NativeSelect
          {...INPUT}
          label="In"
          data={[
            { value: ALL_COLUMNS, label: "All columns" },
            ...columns.map((f) => ({ value: columnValue(f), label: f.label })),
          ]}
          value={form.column}
          onChange={(e) => change({ column: e.currentTarget.value })}
        />
        <NativeSelect
          {...INPUT}
          label="Match"
          data={MATCHES}
          value={form.match}
          onChange={(e) => change({ match: e.currentTarget.value as Form["match"] })}
        />
        <TextInput
          {...INPUT}
          label="Replace with"
          placeholder="Leave empty to clear"
          autoComplete="off"
          value={form.replaceWith}
          onChange={(e) => change({ replaceWith: e.currentTarget.value })}
        />
      </div>
      <Group justify="flex-end" gap="xs" mt={12}>
        <Text role="status" size="sm" c="var(--ff-text-secondary)" data-ff-part="find-replace-count">
          {count(total.cells, "cell")} in {count(total.rows, "row")}
        </Text>
        <Button size="xs" radius={6} className="ff-btn-secondary" data-ff-part="find-replace-close" onClick={onClose}>
          Close
        </Button>
        <Button
          size="xs"
          radius={6}
          className="ff-btn-primary"
          disabled={disabled || !isCounted || total.cells === 0}
          onClick={() => {
            setChangedCells(replaceInRows(toRequest(form, columns)));
            // The button goes off now, and the focus would be lost with it.
            panelRef.current?.focus();
          }}
        >
          Replace in {count(total.cells, "cell")}
        </Button>
      </Group>
    </div>
  );
}
