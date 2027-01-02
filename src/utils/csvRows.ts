import Papa from "papaparse";

/** Papa Parse guesses the line end from this many characters. */
const GUESS_CHARS = 1024 * 1024;

export type LineEnd = "\n" | "\r\n" | "\r";

export interface CsvFormat {
  delimiter: string;
  /** What `lineEndOf` gives for the file. */
  lineEnd: LineEnd;
}

export interface CsvRows {
  /** Whole rows with LF as the only line end. Parse them with `newline: "\n"`. */
  text: string;
  /** Where the next row starts in the file. */
  end: number;
}

/** The line end that Papa Parse picks for the file. The file can have other ones too. */
export function lineEndOf(file: string): LineEnd {
  // A CR at the end of the sample, without its LF, can make the guess CR.
  const end = file.startsWith("\r\n", GUESS_CHARS - 1) ? GUESS_CHARS - 1 : GUESS_CHARS;
  return Papa.parse(file.slice(0, end), { delimiter: ",", preview: 1 }).meta.linebreak as LineEnd;
}

/**
 * The rows of a CSV file from `start` on, until there are `limit.rows` of them or
 * they take `limit.chars` characters of the file.
 *
 * Papa Parse takes one line end for the whole file, so with a Windows line end
 * after the header only, all rows would become one. Here every line end becomes
 * LF, and a quoted cell keeps its own. What counts as a quoted cell is the same
 * as in Papa Parse: a quote is its first character, and after the closing one
 * nothing but spaces comes before the delimiter or the line end.
 *
 * A CR with no LF after it ends a row only when it is the line end of the file.
 * In any other file it is a character of a cell, as in an address that was cut
 * from a text with Windows line ends.
 */
export function readRows(
  file: string,
  { delimiter, lineEnd }: CsvFormat,
  start: number,
  limit: { rows?: number; chars?: number } = {}
): CsvRows {
  const { rows = Infinity, chars = Infinity } = limit;
  const crEndsRow = lineEnd === "\r";
  const special = /["\r\n]/g;
  const cellEnd = new RegExp(`\\s*?(?:[${delimiter}\\n${crEndsRow ? "\\r" : ""}]|$)`, "y");
  let text = "";
  /** The file before this place is in `text`. */
  let done = start;
  let at = start;

  for (let count = 0; ; ) {
    special.lastIndex = at;
    const found = special.exec(file)?.index;
    if (found === undefined) return { text: text + file.slice(done), end: file.length };
    at = found + 1;

    if (file[found] === '"') {
      const before = file[found - 1];
      const opensCell = found === 0 || before === delimiter || before === "\n" || (before === "\r" && crEndsRow);
      if (opensCell) at = afterClosingQuote(file, at, cellEnd);
      continue;
    }
    if (file[found] === "\r") {
      const isPair = file[at] === "\n";
      if (!isPair && !crEndsRow) continue;
      text += `${file.slice(done, found)}\n`;
      if (isPair) at++;
      done = at;
    }
    count++;
    if (count >= rows || at - start >= chars) return { text: text + file.slice(done, at), end: at };
  }
}

/** The place after the quote that closes a cell, or the end of the file when none does. */
function afterClosingQuote(file: string, from: number, cellEnd: RegExp): number {
  for (let quote = file.indexOf('"', from); quote >= 0; quote = file.indexOf('"', quote + 1)) {
    if (file[quote + 1] === '"') {
      quote++;
      continue;
    }
    cellEnd.lastIndex = quote + 1;
    if (cellEnd.test(file)) return quote + 1;
  }
  return file.length;
}
