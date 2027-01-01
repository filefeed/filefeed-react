import type { DataRow, FieldConfig } from "../types";

export interface FindReplaceRequest {
  find: string;
  replaceWith: string;
  /** The whole cell, or every place in it where the text is. */
  match: "cell" | "part";
  /** The fields to search. */
  fieldKeys: string[];
}

/** New values of one row by field key, or null when nothing in it changes. */
export type RowReplacer = (row: DataRow) => Record<string, unknown> | null;

/** A value the way the review grid shows it. */
export const cellText = (value: unknown): string => (value == null ? "" : String(value));

/** The text of a cell after the replace. The same text when it does not match. */
function textReplacer({ find, replaceWith, match }: FindReplaceRequest): ((text: string) => string) | null {
  // Inside a cell a space can be what the user looks for, so there it is kept.
  const wanted = match === "cell" ? find.trim() : find;
  if (!wanted) return null;
  const literal = wanted.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = match === "cell" ? new RegExp(`^${literal}$`, "iu") : new RegExp(literal, "giu");
  // A function, because "$&" in a replacement string has a meaning of its own.
  return (text) => text.replace(pattern, () => replaceWith);
}

/**
 * Says what a find and replace changes in a row. `shown` gives the text of a
 * cell, and `coerce` turns the new text into a value of the field. A cell that matches and keeps its value, such as
 * "1020,5" written over 1020.5, is not a change.
 */
export function createRowReplacer(
  request: FindReplaceRequest,
  fields: FieldConfig[],
  coerce: (text: string, field: FieldConfig) => unknown,
  shown: (value: unknown, field: FieldConfig) => string = cellText
): RowReplacer {
  const replace = textReplacer(request);
  const searched = fields.filter((f) => request.fieldKeys.includes(f.key));
  return (row) => {
    if (!replace) return null;
    let changes: Record<string, unknown> | null = null;
    for (const field of searched) {
      const text = shown(row.data[field.key], field).trim();
      const next = text && replace(text);
      if (next === text) continue;
      const value = coerce(next, field);
      if (Object.is(value, row.data[field.key])) continue;
      (changes ??= {})[field.key] = value;
    }
    return changes;
  };
}

export function countReplacements(rows: DataRow[], replacer: RowReplacer): { cells: number; rows: number } {
  const total = { cells: 0, rows: 0 };
  for (const row of rows) {
    const changes = replacer(row);
    if (!changes) continue;
    total.cells += Object.keys(changes).length;
    total.rows++;
  }
  return total;
}
