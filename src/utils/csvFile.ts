import Papa from "papaparse";
import type { FieldConfig, FieldType, SheetConfig } from "../types";
import { EXCEL } from "../constants";

export interface FileColumn {
  header: string;
  /** The fields this column fills, in config order. More than one only when a saved mapping says so. */
  fields: FieldConfig[];
}

/**
 * The columns of a file that the importer can read back: one for each field,
 * in config order, with a header cell that no other column has. The header is
 * the label of the field, or the source of its saved mapping, since the saved
 * mapping comes before the automatic match. A source that the saved mapping
 * gives to another field, or to none, is never the header of a field.
 */
export function fileColumns({ fields, pipelineMappings }: SheetConfig): FileColumn[] {
  const keys = new Set(fields.map((f) => f.key));
  const sources = new Map<string, string>();
  const taken = new Set<string>();
  for (const { source, target } of pipelineMappings?.fieldMappings ?? []) {
    // Headers are read without the spaces around them, so a source that has some fits no file.
    if (!source || source !== source.trim()) continue;
    if (target && !keys.has(target)) continue;
    taken.add(source);
    if (target && !sources.has(target)) sources.set(target, source);
  }

  const columns = new Map<string, FileColumn>();
  for (const field of fields) {
    let header = sources.get(field.key);
    if (header === undefined) {
      const key = field.key.trim();
      header = field.label?.trim() || key;
      if (taken.has(header)) header = key;
      for (let n = 2; taken.has(header); n++) header = `${key}_${n}`;
      taken.add(header);
    }
    const column = columns.get(header);
    if (column) column.fields.push(field);
    else columns.set(header, { header, fields: [field] });
  }
  return [...columns.values()];
}

/** The cells of one line of a file. Nothing in it: an empty line. */
export type TextRow = (string | null)[];

/** The text of a CSV file. */
export function toCsv(rows: TextRow[]): string {
  // Quotes around every cell, so that the reader cannot take a semicolon in one for the delimiter.
  return Papa.unparse(rows, { quotes: true });
}

const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/**
 * In a number or date column Excel has to read what the user types, by the settings of the computer:
 * the importer then gets the number or the date itself, and not a text such as `1.234` that has two meanings.
 */
const TEXT_TYPES: ReadonlySet<FieldType> = new Set<FieldType>(["string", "email", "phone", "enum"]);

const textHeadersOf = (sheet: SheetConfig): Set<string> =>
  new Set(fileColumns(sheet).filter((c) => c.fields.every((f) => TEXT_TYPES.has(f.type))).map((c) => c.header));

/** The bytes of a text in UTF-8. Half an emoji counts as three and not as two, which is near enough for a limit. */
function utf8Size(text: string): number {
  let size = text.length;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code > 0x7f) size += code > 0x7ff ? 2 : 1;
  }
  return size;
}

/** Counted before the writer starts, because the page stands still while it works. */
function isTooLargeForExcel(rows: TextRow[]): boolean {
  let cells = 0;
  let bytes = 0;
  for (const row of rows) {
    cells += row.length;
    for (const text of row) if (text) bytes += utf8Size(text);
    if (cells > EXCEL.MAX_CELLS_TO_WRITE || bytes > EXCEL.MAX_TEXT_BYTES_TO_WRITE) return true;
  }
  return false;
}

/** The Excel file, or undefined when the table has to be a CSV. */
async function excelFile(rows: TextRow[], sheet: SheetConfig): Promise<Blob | undefined> {
  if (isTooLargeForExcel(rows)) return undefined;
  try {
    const { textXlsx } = await import("./writeExcel");
    const bytes = textXlsx(rows, sheet.name || sheet.slug, textHeadersOf(sheet));
    // The importer would not take a larger one back.
    return bytes.byteLength > EXCEL.MAX_FILE_MB * 1024 * 1024 ? undefined : new Blob([bytes], { type: XLSX_TYPE });
  } catch {
    // The writer did not load, or a cell has more text than Excel takes. A CSV is better than a click that does nothing.
    return undefined;
  }
}

/**
 * Gives the user the rows as a file that the importer can read back. An Excel
 * file and not a CSV: Excel splits a CSV by the list separator of the computer,
 * so where that is a semicolon a file with commas ends up in column A. The
 * importer goes by the extension, so it always fits what is in the file.
 */
export async function downloadTable(rows: TextRow[], sheet: SheetConfig, fileName: string): Promise<void> {
  const base = fileName.replace(/\.(xlsx|csv)$/i, "");
  const excel = await excelFile(rows, sheet);
  if (excel) return saveFile(excel, `${base}.xlsx`);
  // Excel reads accents right only after a byte order mark.
  saveFile(new Blob(["\uFEFF", toCsv(rows)], { type: "text/csv;charset=utf-8" }), `${base}.csv`);
}

/** Gives the user an empty file with the columns of the sheet. */
export const downloadTemplate = (sheet: SheetConfig, fileName: string): Promise<void> =>
  downloadTable([fileColumns(sheet).map((c) => c.header)], sheet, fileName);

function saveFile(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  // Never added to the page, so that a router of the host does not see the click.
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  // Some browsers read the file only after the click.
  setTimeout(() => URL.revokeObjectURL(url), 40_000);
}
