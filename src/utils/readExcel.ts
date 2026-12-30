import { read, utils, SSF } from "xlsx";
import type { CellObject, WorkBook, WorkSheet } from "xlsx";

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
function pickSheet(workbook: WorkBook): WorkSheet | undefined {
  const visible = workbook.SheetNames.filter((_, i) => !workbook.Workbook?.Sheets?.[i]?.Hidden);
  const name = [...visible, ...workbook.SheetNames].find((n) => hasContent(workbook.Sheets[n]));
  return name === undefined ? undefined : workbook.Sheets[name];
}

export function readExcelGrid(bytes: Uint8Array): unknown[][] {
  let workbook: WorkBook;
  try {
    workbook = read(bytes, { type: "array", dense: true, cellNF: true, cellText: true });
  } catch (err) {
    const reason = err instanceof Error ? err.message : "";
    throw new Error(
      /password/i.test(reason)
        ? "The Excel file is protected with a password. Remove the password and try again."
        : "The Excel file could not be read. It may be damaged or not a real Excel file."
    );
  }
  const sheet = pickSheet(workbook);
  if (!sheet) return [];
  const date1904 = Boolean(workbook.Workbook?.WBProps?.date1904);
  const range = utils.decode_range(sheet["!ref"]!);
  const data = (sheet["!data"] ?? []) as (CellObject[] | undefined)[];
  const grid: unknown[][] = [];
  for (let r = 0; r <= range.e.r; r++) {
    const row = data[r];
    const cells: unknown[] = [];
    if (row) for (let c = range.s.c; c <= range.e.c; c++) cells.push(readCell(row[c], date1904));
    grid.push(cells);
  }
  return grid;
}
