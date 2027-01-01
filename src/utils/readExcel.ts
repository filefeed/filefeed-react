import { read, utils, SSF } from "xlsx";
import type { CellObject, WorkBook, WorkSheet } from "xlsx";
import { previewOf } from "./filePreview";
import type { SheetPreview } from "./filePreview";

const pad = (n: number, len = 2): string => String(n).padStart(len, "0");

/** Excel stores dates as numbers. Only the cell's format says it is a date. */
function readDateCell(value: number, date1904: boolean): string | null {
  const d = SSF.parse_date_code(value, { date1904 }) as
    | { y: number; m: number; d: number; H: number; M: number; S: number }
    | null;
  if (!d) return null;
  const time = `${pad(d.H)}:${pad(d.M)}:${pad(Math.floor(d.S))}`;
  if (value < 1 && value >= 0) return time;
  const date = `${pad(d.y, 4)}-${pad(d.m)}-${pad(d.d)}`;
  return d.H || d.M || Math.floor(d.S) ? `${date} ${time}` : date;
}

function readCell(cell: CellObject | undefined, date1904: boolean): unknown {
  if (!cell || cell.t === "z") return "";
  if (cell.t === "e") return cell.w ?? "";
  if (cell.t !== "n") return cell.v ?? "";
  const format = typeof cell.z === "string" ? cell.z : "";
  const value = cell.v as number;
  if (format && SSF.is_date(format)) return readDateCell(value, date1904) ?? value;
  // 00042 with the number format 00000 is an ID, not the number 42.
  if (/^0{2,}$/.test(format) && cell.w) return cell.w;
  return value;
}

const hasContent = (sheet: WorkSheet | undefined): boolean => Boolean(sheet?.["!ref"]);

/** The first visible sheet that has something in it. */
function pickSheet(workbook: WorkBook): string | undefined {
  const visible = workbook.SheetNames.filter((_, i) => !isHidden(workbook, i));
  return [...visible, ...workbook.SheetNames].find((n) => hasContent(workbook.Sheets[n]));
}

const isHidden = (workbook: WorkBook, index: number): boolean =>
  Boolean(workbook.Workbook?.Sheets?.[index]?.Hidden);

/** The rows of a sheet, read one at a time. */
function rowsOf(sheet: WorkSheet | undefined, date1904: boolean) {
  if (!sheet || !hasContent(sheet)) return { length: 0, rowAt: (): unknown[] => [] };
  const range = utils.decode_range(sheet["!ref"]!);
  const data = (sheet["!data"] ?? []) as (CellObject[] | undefined)[];
  const rowAt = (r: number): unknown[] => {
    const row = data[r];
    const cells: unknown[] = [];
    // Cells after the last one of the row are blank, however wide the sheet is.
    const end = row ? Math.min(range.e.c, row.length - 1) : -1;
    for (let c = range.s.c; c <= end; c++) cells.push(readCell(row![c], date1904));
    return cells;
  };
  return { length: range.e.r + 1, rowAt };
}

export interface ExcelContent {
  /** The sheet that was read. Not set when the file has none to read. */
  sheetName?: string;
  grid: unknown[][];
  /** The sheets a user can choose from: the visible ones with a value in them, or else the hidden ones. */
  previews: (skipped: ReadonlySet<number>) => SheetPreview[];
}

/** Reads one sheet: the one with this name, or the default one. */
export function readExcelContent(bytes: Uint8Array, name?: string): ExcelContent {
  let workbook: WorkBook;
  try {
    workbook = read(bytes, {
      type: "array",
      dense: true,
      cellNF: true,
      cellText: true,
      // Leaves the other sheets unread. Only .xlsx files know this option.
      ...(name === undefined ? {} : { sheets: name }),
    });
  } catch (err) {
    const reason = err instanceof Error ? err.message : "";
    throw new Error(
      /password/i.test(reason)
        ? "The Excel file is protected with a password. Remove the password and try again."
        : "The Excel file could not be read. It may be damaged or not a real Excel file."
    );
  }
  const date1904 = Boolean(workbook.Workbook?.WBProps?.date1904);
  const sheetName = name ?? pickSheet(workbook);
  const { length, rowAt } = rowsOf(sheetName === undefined ? undefined : workbook.Sheets[sheetName], date1904);
  const previews = (skipped: ReadonlySet<number>): SheetPreview[] => {
    const withValues = (hidden: boolean) =>
      workbook.SheetNames.filter((_, i) => isHidden(workbook, i) === hidden)
        .map((n) => {
          const rows = rowsOf(workbook.Sheets[n], date1904);
          return { name: n, ...previewOf(rows.length, rows.rowAt, skipped) };
        })
        .filter((s) => s.rowCount > 0);
    const visible = withValues(false);
    return visible.length > 0 ? visible : withValues(true);
  };
  return { sheetName, grid: Array.from({ length }, (_, r) => rowAt(r)), previews };
}
