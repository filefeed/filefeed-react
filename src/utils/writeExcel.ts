import { utils, writeXLSX } from "xlsx";

/** A name that Excel takes for a sheet: 31 characters at most, some are not allowed, and "History" is its own. */
function sheetNameFrom(name: string): string {
  const allowed = [...name.replace(/[\p{Cc}\\/?*[\]:]/gu, " ")];
  while (allowed.join("").length > 31) allowed.pop();
  const trimmed = allowed.join("").replace(/^[\s']+|[\s']+$/g, "");
  return !trimmed || /^history$/i.test(trimmed) ? "Sheet1" : trimmed;
}

/** The bytes of an .xlsx file with one sheet that has one row of text cells. */
export function headerRowXlsx(headers: string[], name: string): ArrayBuffer {
  const sheet = utils.aoa_to_sheet([headers]);
  sheet["!cols"] = headers.map((h) => ({ wch: Math.min(Math.max(h.length + 2, 12), 40) }));
  const book = utils.book_new();
  utils.book_append_sheet(book, sheet, sheetNameFrom(name));
  return writeXLSX(book, { type: "array" }) as ArrayBuffer;
}
