import { utils, writeXLSX } from "xlsx";
import type { TextRow } from "./csvFile";

/** A name that Excel takes for a sheet: 31 characters at most, some are not allowed, and "History" is its own. */
function sheetNameFrom(name: string): string {
  const allowed = [...name.replace(/[\p{Cc}\p{Cs}\\/?*[\]:]/gu, " ")];
  while (allowed.join("").length > 31) allowed.pop();
  const trimmed = allowed.join("").replace(/^[\s']+|[\s']+$/g, "");
  return !trimmed || /^history$/i.test(trimmed) ? "Sheet1" : trimmed;
}

/**
 * The text of a cell. A line break in Excel is a LF, and the reader gives a CR LF back as one too.
 * In an .xlsx file `_x0041_` stands for "A", so a value that has it as text needs its own mark before it.
 * In a browser SheetJS joins half an emoji, which a text cut by its length can end in, with the
 * character after it. At the end of a cell that is the tag that closes it, and the file is broken.
 */
const cellText = (text: string): string =>
  text.replace(/\r\n/g, "\n").replace(/_(?=x[\da-f]{4})/gi, "_x005F_").replace(/\p{Cs}/gu, "\uFFFD");

/**
 * The bytes of an .xlsx file with one sheet. Every cell is text, so Excel does not make a number of
 * `00042` or its own date of `2026-04-03`. Throws for a cell with more text than Excel takes (32,767 characters).
 */
export function textXlsx(rows: TextRow[], name: string): ArrayBuffer {
  const cells = rows.map((row) => row.map((text) => text && cellText(text)));
  const sheet = utils.aoa_to_sheet(cells, { dense: true });
  const headers = rows.find((row) => row.length > 0) ?? [];
  sheet["!cols"] = headers.map((h) => ({ wch: Math.min(Math.max((h ?? "").length + 2, 12), 40) }));
  const book = utils.book_new();
  utils.book_append_sheet(book, sheet, sheetNameFrom(name));
  // Texts go into the shared table, as in a file that Excel saved: SheetJS decodes a text in the cell itself
  // twice when it reads it, so "&amp;" came back as "&". Packed, the file is less than a third of the size.
  return writeXLSX(book, { type: "array", bookSST: true, compression: true }) as ArrayBuffer;
}
