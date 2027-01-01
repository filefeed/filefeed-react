/** A row of the file as the picker shows it. */
export interface PreviewRow {
  /** Row number in the file, counted from 1. */
  number: number;
  cells: string[];
}

/** What the picker needs to know about a sheet, without keeping its rows. */
export interface SheetPreview {
  /** Not set for a CSV file. */
  name?: string;
  /** The first rows with content. */
  rows: PreviewRow[];
  /** How many rows of the sheet have content. */
  rowCount: number;
  /** How many columns the rows above have in the file. */
  columnCount: number;
}

const PREVIEW_ROWS = 20;
/** A wider or longer preview would only slow the page down. The import itself has no such limit. */
const PREVIEW_COLUMNS = 50;
const PREVIEW_CELL_CHARS = 200;

export const isEmptyCell = (v: unknown): boolean =>
  v === null || v === undefined || (typeof v === "string" && v.trim() === "");

/** Rows listed in `skipped` are left out, as they are from the import. */
export function previewOf(
  length: number,
  rowAt: (index: number) => unknown[],
  skipped: ReadonlySet<number>
): SheetPreview {
  const rows: PreviewRow[] = [];
  let rowCount = 0;
  let columnCount = 0;
  for (let i = 0; i < length; i++) {
    if (skipped.has(i + 1)) continue;
    const row = rowAt(i);
    if (!row.some((c) => !isEmptyCell(c))) continue;
    rowCount++;
    if (rows.length === PREVIEW_ROWS) continue;
    let width = row.length;
    while (isEmptyCell(row[width - 1])) width--;
    columnCount = Math.max(columnCount, width);
    rows.push({
      number: i + 1,
      cells: row.slice(0, Math.min(width, PREVIEW_COLUMNS)).map((c) => String(c ?? "").trim().slice(0, PREVIEW_CELL_CHARS)),
    });
  }
  return { rows, rowCount, columnCount };
}

/** How many rows of data are left when this row is the header. */
export const rowsBelow = (sheet: SheetPreview, headerRow: number): number =>
  sheet.rowCount - sheet.rows.findIndex((r) => r.number === headerRow) - 1;
