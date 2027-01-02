import { utils, writeXLSX } from "xlsx";
import type { CellObject, ColInfo, WorkBook } from "xlsx";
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

/** The format "Text" of Excel: what the user types in such a cell stays as it is, so `00051` is not the number 51. */
const TEXT = "@";

/**
 * The formats of the file by their number in Excel. Without its own table a file gets the one of the last file
 * that SheetJS read. One from LibreOffice has General there under a second number, which then is a style too.
 */
const FORMATS = { 0: "General", 49: TEXT };

/**
 * A column of the sheet. SheetJS has no option for the format of a whole column, which also counts for the
 * rows below the last one, but it writes `width` into the tag unchanged: the format goes in behind the number.
 * It is style 1, the first one after General, because FORMATS has no other one.
 */
function columnOf(header: string | null, isText: boolean): ColInfo {
  const chars = Math.min(Math.max((header ?? "").length + 2, 12), 40);
  return isText ? { width: `${chars + 5 / 6}" style="1` as unknown as number } : { wch: chars };
}

/**
 * The bytes of an .xlsx file with one sheet. Every value is text, so Excel does not make a number of
 * `00042` or its own date of `2026-04-03`. The columns under `textHeaders` have the format Text too, also
 * where they are blank. Throws for a cell with more text than Excel takes (32,767 characters).
 */
export function textXlsx(rows: TextRow[], name: string, textHeaders: ReadonlySet<string> = new Set()): ArrayBuffer {
  const headers = rows.find((row) => row.length > 0) ?? [];
  const isText = headers.map((h) => h !== null && textHeaders.has(h));
  const cells = rows.map((row) =>
    row.map((text, c): string | null | CellObject => {
      const value = text && cellText(text);
      if (!isText[c]) return value;
      return value === null ? { t: "z", z: TEXT } : { t: "s", v: value, z: TEXT };
    })
  );
  const sheet = utils.aoa_to_sheet(cells, { dense: true });
  sheet["!cols"] = headers.map((h, c) => columnOf(h, isText[c]));
  const book: WorkBook & { SSF: typeof FORMATS } = { ...utils.book_new(), SSF: { ...FORMATS } };
  utils.book_append_sheet(book, sheet, sheetNameFrom(name));
  // Texts go into the shared table, as in a file that Excel saved: SheetJS decodes a text in the cell itself
  // twice when it reads it, so "&amp;" came back as "&". Packed, the file is less than a third of the size.
  return writeXLSX(book, { type: "array", bookSST: true, compression: true }) as ArrayBuffer;
}
