"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import { Button, Group, Text } from "@mantine/core";
import type { FileSource, SourceChoice, SourcePickerState } from "../hooks/useFileImport";
import type { ImportedData } from "../types";
import { useLanguage } from "../provider/LanguageContext";
import type { Language } from "../texts";
import { rowsBelow } from "../utils/filePreview";
import type { PreviewRow, SheetPreview } from "../utils/filePreview";
import { Notice } from "./Notice";

/** One line that says which part of the file is imported. */
export function describeSource({ sheets }: FileSource, data: ImportedData, { say }: Language): string {
  const row = String(data.headerRow);
  const sheet = data.sheetName;
  if (sheet === undefined) return say("sourceRow", { row });
  if (sheets.length <= 1) return say("sourceSheet", { sheet, row });
  return say("sourceSheets", { sheet, position: sheets.findIndex((s) => s.name === sheet) + 1, count: sheets.length, row });
}

/** Why this header row cannot be imported, or null when it can. */
function whyNot(sheet: SheetPreview, headerRow: number, { say }: Language, maxRows?: number): string | null {
  const count = rowsBelow(sheet, headerRow);
  const row = String(headerRow);
  if (count === 0) return say("pickerNoRows", { row });
  if (maxRows != null && count > maxRows) return say("pickerTooManyRows", { count, row, limit: maxRows });
  return null;
}

/** Enough of a row to recognize it when it is read aloud. */
const spoken = (row: PreviewRow, { say }: Language): string =>
  say("pickerRow", {
    row: String(row.number),
    values: row.cells.filter(Boolean).slice(0, 6).join(say("separator")),
  });

/** Moves the focus there, unless the user is busy somewhere else on the page. */
export function focusWithin(target: HTMLElement | null | undefined): void {
  const active = target?.ownerDocument.activeElement;
  const isFree = !active || active === target?.ownerDocument.body;
  if (isFree || target?.closest(".filefeed-root")?.contains(active)) target?.focus();
}

export interface SourcePickerProps extends SourcePickerState {
  isReading: boolean;
  onChoose: (choice: SourceChoice) => void;
  onClose: () => void;
}

/** Lets the user say which sheet to import and which row holds the headers. */
export function SourcePicker({ source, current, failure, isReading, onChoose, onClose }: SourcePickerProps) {
  const { sheets, maxRows } = source;
  const language = useLanguage();
  const { say } = language;
  const id = useId();
  const panelRef = useRef<HTMLDivElement | null>(null);

  // A failed file opens on the sheet the message is about, when that one is in the list.
  const [sheetIndex, setSheetIndex] = useState(() => {
    const used = current ? sheets.findIndex((s) => s.name === current.sheetName) : 0;
    return Math.max(0, used);
  });
  const sheet = sheets[sheetIndex];
  const [headerRow, setHeaderRow] = useState(current?.headerRow ?? sheet.rows[0].number);
  const problem = whyNot(sheet, headerRow, language, maxRows);

  useEffect(() => {
    focusWithin(panelRef.current?.querySelector<HTMLInputElement>("tr input:checked"));
  }, []);

  const showSheet = (index: number) => {
    setSheetIndex(index);
    const isCurrent = current !== undefined && sheets[index].name === current.sheetName;
    setHeaderRow(isCurrent ? current.headerRow : sheets[index].rows[0].number);
  };

  const shownColumns = Math.max(...sheet.rows.map((r) => r.cells.length));
  const moreRows = sheet.rowCount > sheet.rows.length;
  const moreColumns = sheet.columnCount > shownColumns;

  return (
    <div
      ref={panelRef}
      role="group"
      aria-labelledby={`${id}-title`}
      tabIndex={-1}
      data-ff-part="source-picker"
      style={{ outline: "none" }}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented) return;
        // Only the picker closes, not a dialog of the host around it.
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
    >
      {failure ? <Notice notice={{ kind: "error", message: failure.message }} /> : null}
      <Text id={`${id}-title`} size="sm" fw={600}>
        {say(sheets.length > 1 ? "pickerSheetTitle" : "pickerRowTitle")}
      </Text>
      <Text size="sm" c="var(--ff-text-muted)" mt={2}>
        {say("pickerHelp")}
      </Text>

      {sheets.length > 1 ? (
        <div role="radiogroup" aria-label={say("pickerSheets")} className="ff-picker-sheets">
          {sheets.map((s, i) => (
            <label key={i} className="ff-picker-sheet" data-selected={i === sheetIndex || undefined}>
              <input
                type="radio"
                className="ff-radio"
                name={`${id}-sheet`}
                checked={i === sheetIndex}
                disabled={isReading}
                onChange={() => showSheet(i)}
              />
              <span>{s.name}</span>
            </label>
          ))}
        </div>
      ) : sheet.name !== undefined ? (
        <Text size="sm" mt={12} style={{ overflowWrap: "anywhere" }}>{say("pickerSheet", { sheet: sheet.name })}</Text>
      ) : null}

      <div role="radiogroup" aria-label={say("pickerRows")} className="ff-picker-rows">
        <table aria-label={say(source.isCSV ? "pickerFileTable" : "pickerSheetTable")}>
          <tbody>
            {sheet.rows.map((row) => (
              <tr
                key={`${sheetIndex}-${row.number}`}
                data-state={row.number === headerRow ? "header" : row.number < headerRow ? "above" : undefined}
                onClick={(e) => {
                  if (isReading) return;
                  setHeaderRow(row.number);
                  // So that the arrow keys go on from the row that was clicked.
                  e.currentTarget.querySelector("input")?.focus();
                }}
              >
                <th scope="row">
                  <label>
                    <input
                      type="radio"
                      className="ff-radio"
                      name={`${id}-row`}
                      aria-label={spoken(row, language)}
                      checked={row.number === headerRow}
                      disabled={isReading}
                      onChange={() => setHeaderRow(row.number)}
                    />
                    <span>{row.number}</span>
                  </label>
                </th>
                {Array.from({ length: shownColumns }, (_, c) => (
                  <td key={c} title={row.cells[c] || undefined}>{row.cells[c]}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {moreColumns || moreRows ? (
        <Text size="xs" c="var(--ff-text-muted)" mt={6}>
          {moreRows ? say("pickerMoreRows", { shown: sheet.rows.length, count: sheet.rowCount }) : ""}
          {moreColumns ? ` ${say("pickerMoreColumns", { shown: shownColumns, count: sheet.columnCount })}` : ""}
        </Text>
      ) : null}

      <Group justify="flex-end" gap="xs" mt={12}>
        <Text id={`${id}-problem`} role="status" size="sm" c="var(--ff-error)">{problem}</Text>
        <Button size="xs" radius={6} className="ff-btn-secondary" data-ff-part="source-cancel" onClick={onClose}>
          {say("pickerCancel")}
        </Button>
        <Button
          size="xs"
          radius={6}
          className="ff-btn-primary"
          loading={isReading}
          disabled={problem !== null}
          aria-describedby={problem ? `${id}-problem` : undefined}
          onClick={() => {
            if (!isReading) onChoose({ sheetName: sheet.name, headerRow });
          }}
        >
          {say("pickerConfirm", { row: String(headerRow) })}
        </Button>
      </Group>
    </div>
  );
}
