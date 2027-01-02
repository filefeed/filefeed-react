import type { DataRow, FieldConfig, ProcessingOptions, SheetConfig } from "../types";
import { formatDate, parseDateInFormat } from "./coerce";
import { fileColumns } from "./csvFile";
import type { TextRow } from "./csvFile";
import { getDateOutputFormat, nameIdentity, namesOf } from "./dataProcessing";
import { ENGLISH } from "../texts";
import type { Language } from "../texts";

/**
 * The header of the column with the messages in the file of rows with errors:
 * the first of "Errors", "Errors 2", "Errors 3" (or the text of the host app)
 * that no field of the sheet goes by. The file is written and read with this
 * one answer, so that the messages never end up in a field.
 */
export function errorsHeader({ fields, pipelineMappings }: SheetConfig, { say }: Language = ENGLISH): string {
  const sources = (pipelineMappings?.fieldMappings ?? []).filter((m) => m.target).map((m) => m.source ?? "");
  const taken = new Set([...fields.flatMap(namesOf), ...sources].map(nameIdentity));
  // Headers are read without the spaces around them, and one with nothing in it gets another name.
  const name = say("errorsFileHeader").trim() || ENGLISH.say("errorsFileHeader");
  let header = name;
  for (let n = 2; taken.has(nameIdentity(header)); n++) header = `${name} ${n}`;
  return header;
}

/**
 * The lines of a file with the rows that have errors: the columns in `shown`,
 * and one more with the messages. The importer reads it back with no action of
 * the user.
 */
export function errorRowsTable(
  rows: DataRow[],
  sheet: SheetConfig,
  shown: FieldConfig[],
  { dateOutputFormat, skipRows }: Pick<ProcessingOptions, "dateOutputFormat" | "skipRows"> = {},
  language: Language = ENGLISH
): TextRow[] {
  const shownKeys = new Set(shown.map((f) => f.key));
  // Headers come from the whole sheet. A column that fills two fields has the value of the first one in the grid.
  const columns = fileColumns(sheet).flatMap(({ header, fields }) => {
    const field = fields.find((f) => shownKeys.has(f.key));
    return field ? [{ header, field }] : [];
  });

  const content: TextRow[] = [[...columns.map((c) => c.header), errorsHeader(sheet, language)]];
  for (const row of rows) {
    if (row.isValid) continue;
    content.push([
      ...columns.map(({ field }) => fileValue(row.data[field.key], field, dateOutputFormat)),
      row.errors.map((e) => e.message).join("; "),
    ]);
  }

  // The importer ignores the rows with these numbers, so they stay empty.
  const skipped = new Set(skipRows);
  const lines: TextRow[] = [];
  for (const cells of content) {
    while (skipped.has(lines.length + 1)) lines.push([]);
    lines.push(cells);
  }
  return lines;
}

/** The value as the grid shows it, but a date in the one notation that cannot swap day and month. */
function fileValue(value: unknown, field: FieldConfig, dateOutputFormat?: string): string | null {
  if (value == null) return null;
  const text = String(value);
  if (field.type !== "date") return text;
  const date = parseDateInFormat(text, getDateOutputFormat(field.format, dateOutputFormat));
  return date ? formatDate(date) : text;
}
