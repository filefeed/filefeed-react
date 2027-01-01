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
 * the label of the field, or the source of its saved mapping, since a saved
 * mapping that fits a file turns the automatic match off.
 */
export function fileColumns({ fields, pipelineMappings }: SheetConfig): FileColumn[] {
  const keys = new Set(fields.map((f) => f.key));
  const sources = new Map<string, string>();
  for (const { source, target } of pipelineMappings?.fieldMappings ?? []) {
    // Headers are read without the spaces around them, so a source that has some fits no file.
    if (!source || source !== source.trim()) continue;
    if (keys.has(target) && !sources.has(target)) sources.set(target, source);
  }

  const taken = new Set(sources.values());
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
  // Quotes around the other delimiters too, so that the reader cannot take one of them for the delimiter.
  return Papa.unparse(rows, { quotes: (cell) => /[;\t|]/.test(String(cell)) });
}

export function downloadCsv(rows: unknown[][], fileName: string): void {
  // Excel reads accents right only after a byte order mark.
  const url = URL.createObjectURL(new Blob(["\uFEFF", toCsv(rows)], { type: "text/csv;charset=utf-8" }));
  // Never added to the page, so that a router of the host does not see the click.
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  // Some browsers read the file only after the click.
  setTimeout(() => URL.revokeObjectURL(url), 40_000);
}
