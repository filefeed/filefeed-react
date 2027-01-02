import Papa from "papaparse";
import type { FieldConfig, SheetConfig } from "../types";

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

/** The text of a CSV file. */
export function toCsv(rows: unknown[][]): string {
  // Quotes around every cell, so that the reader cannot take a semicolon in one for the delimiter.
  return Papa.unparse(rows, { quotes: true });
}

export function downloadCsv(rows: unknown[][], fileName: string): void {
  // Excel reads accents right only after a byte order mark.
  saveFile(new Blob(["\uFEFF", toCsv(rows)], { type: "text/csv;charset=utf-8" }), fileName);
}

const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/**
 * Gives the user an empty file with the columns of the sheet. An Excel file and
 * not a CSV: Excel splits a CSV by the list separator of the computer, so where
 * that is a semicolon every header of a file with commas ends up in cell A1.
 * The importer goes by the extension, so it always fits what is in the file.
 */
export async function downloadTemplate(sheet: SheetConfig, fileName: string): Promise<void> {
  const headers = fileColumns(sheet).map((c) => c.header);
  const name = fileName.replace(/\.(xlsx|csv)$/i, "");
  let bytes: ArrayBuffer;
  try {
    const { headerRowXlsx } = await import("./writeExcel");
    bytes = headerRowXlsx(headers, sheet.name || sheet.slug);
  } catch {
    // The writer is loaded on the click. When that fails, a CSV is better than a click that does nothing.
    downloadCsv([headers], `${name}.csv`);
    return;
  }
  saveFile(new Blob([bytes], { type: XLSX_TYPE }), `${name}.xlsx`);
}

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
