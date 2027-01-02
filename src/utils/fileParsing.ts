import Papa from "papaparse";
import type { ImportedData, MetadataRowInfo } from "../types";
import { lineEndOf, readRows } from "./csvRows";
import type { LineEnd } from "./csvRows";
import { nameIdentity } from "./dataProcessing";
import { decodeText } from "./decodeText";
import { isEmptyCell, previewOf } from "./filePreview";
import type { SheetPreview } from "./filePreview";
import { EXCEL } from "../constants";
import { ENGLISH } from "../texts";
import type { Language } from "../texts";

export interface ParseOptions {
  autoDetectMetadataRow?: boolean;
  skipRows?: number[];
  /** The sheet to read. Default: the first visible one with something in it. */
  sheetName?: string;
  /** The row of the file with the headers. Rows above it are left out. Default: the first row with content. */
  headerRow?: number;
  /** Header of the column with error messages. It reads like instructions, so the metadata row is found without it. */
  errorsHeader?: string;
  /** The names that columns are known by. They decide between two delimiters that split the rows equally well. */
  columnNames?: readonly string[];
  /** The texts of the error messages and of the names for columns without a header. Default English. */
  language?: Language;
}

/** The file was read, but the sheet and header row in use give no rows, or too many. */
export class UnusableTableError extends Error {}

const RULE_INDICATOR = /\b(only|accept(ed|able)?|correct|format(ting|ted)?|allowed|valid|values?|must|should|required|optional|note|enum|two decimals?|date format|use \w+|enter \w+|provide |if |when )/i;

/**
 * Spots a "validation rules" row that template files sometimes carry as their
 * last row ("Accepted values: ..."). At least 40% of its filled cells must use
 * rule-like words and one of them must read like a sentence, so a normal row
 * with a long address or email is not mistaken for one.
 */
export function detectMetadataRow(
  rows: Record<string, unknown>[],
  headers: string[]
): MetadataRowInfo | null {
  if (rows.length < 3) return null;
  const last = rows[rows.length - 1];
  const hints: Record<string, string> = {};
  for (const h of headers) {
    const v = last[h];
    if (v != null && String(v).trim() !== "") hints[h] = String(v);
  }
  const cells = Object.values(hints);
  if (cells.length < 2) return null;
  const ruleCells = cells.filter((v) => RULE_INDICATOR.test(v));
  if (ruleCells.length / cells.length < 0.4) return null;
  if (!ruleCells.some((v) => v.length > 22)) return null;
  return { rowIndex: rows.length - 1, hints };
}

/**
 * Turns the raw grid of a CSV or Excel file into headers and row objects.
 * The first row with any content is the header, unless `headerRow` names
 * another one. Blank rows are dropped,
 * repeated headers get a suffix, and data in a column without a header is kept
 * under "Column N" instead of being lost.
 */
export function gridToImportedData(
  grid: unknown[][],
  file: { name: string; type: "csv" | "excel"; sheetName?: string },
  maxRows?: number,
  options?: ParseOptions
): ImportedData {
  const { say } = options?.language ?? ENGLISH;
  const skip = new Set(options?.skipRows ?? []);
  const isKept = (row: unknown[], i: number) => !skip.has(i + 1) && row.some((c) => !isEmptyCell(c));
  const first = options?.headerRow ?? 1;
  const headerIndex = grid.findIndex((row, i) => i + 1 >= first && isKept(row, i));

  if (headerIndex < 0) throw new UnusableTableError(say("fileEmpty"));
  const headerRow = grid[headerIndex];
  const body = grid.filter((row, i) => i > headerIndex && isKept(row, i));
  if (body.length === 0) throw new UnusableTableError(say("fileNoRows"));
  if (maxRows != null && body.length > maxRows) {
    throw new UnusableTableError(say("fileTooManyRows", { count: body.length, limit: maxRows }));
  }

  let width = headerRow.length;
  for (const row of body) {
    for (let i = row.length - 1; i >= width; i--) {
      if (!isEmptyCell(row[i])) {
        width = i + 1;
        break;
      }
    }
  }

  const used = new Set<string>();
  const columns: { index: number; name: string }[] = [];
  for (let index = 0; index < width; index++) {
    let name = String(headerRow[index] ?? "").trim();
    if (!name) {
      if (!body.some((row) => !isEmptyCell(row[index]))) continue;
      const number = String(index + 1);
      name = say("fileUnnamedColumn", { number }).trim() || number;
    }
    const base = name;
    for (let n = 2; used.has(name); n++) name = `${base}_${n}`;
    used.add(name);
    columns.push({ index, name });
  }

  const headers = columns.map((c) => c.name);
  let rows = body.map((cells) => {
    const row: Record<string, unknown> = {};
    for (const { index, name } of columns) {
      const v = cells[index] ?? "";
      row[name] = typeof v === "string" ? v.trim() : v;
    }
    return row;
  });

  let metadataRow: MetadataRowInfo | undefined;
  if (options?.autoDetectMetadataRow) {
    metadataRow = detectMetadataRow(rows, headers.filter((h) => h !== options.errorsHeader)) ?? undefined;
    if (metadataRow) rows = rows.slice(0, metadataRow.rowIndex);
  }

  return {
    headers,
    rows,
    fileName: file.name,
    fileType: file.type,
    ...(file.sheetName === undefined ? {} : { sheetName: file.sheetName }),
    headerRow: headerIndex + 1,
    ...(metadataRow ? { metadataRow } : {}),
  };
}

/** A CSV file is read in slices of this many characters, and then up to the end of a row. */
const SLICE_CHARS = 1024 * 1024;

/** The rows of a CSV file that the delimiter is found with. */
const SAMPLE_ROWS = 25;

const DELIMITERS = [",", ";", "\t", "|"];

/** The delimiter at the edge of a cell, "" at the start or end of a row, null for any other character. */
function cellEdge(char: string | undefined): string | null {
  if (char === undefined || char === "\n" || char === "\r") return "";
  return DELIMITERS.includes(char) ? char : null;
}

/**
 * The delimiter of a quoted cell that splitting by `delimiter` would break, or
 * undefined when there is none. It looks at the cells that start before `end`,
 * and only a cell on one line counts. When a quote belongs to no cell, as in
 * `Width 5"`, the file does not use quotes the usual way, so they prove nothing
 * and the answer is undefined too.
 *
 * Papa Parse does not take a quote after a space for the start of a cell, but
 * here it must count as one, or the quote that closes that cell could be taken
 * for the start of the next.
 */
function brokenCellOwner(text: string, end: number, delimiter: string): string | undefined {
  let owner: string | undefined;
  let close: number;
  for (let open = text.indexOf('"'); open >= 0 && open < end; open = text.indexOf('"', close + 1)) {
    close = text.indexOf('"', open + 1);
    while (close >= 0 && text[close + 1] === '"') close = text.indexOf('"', close + 2);
    if (close < 0) return undefined;
    let before = open - 1;
    while (text[before] === " ") before--;
    let after = close + 1;
    while (text[after] === " ") after++;
    const left = cellEdge(text[before]);
    const right = cellEdge(text[after]);
    if (left === null || right === null || (left && right && left !== right)) return undefined;

    const own = left || right;
    const cell = text.slice(open, close);
    if (own && own !== delimiter && cell.includes(delimiter) && !/[\r\n]/.test(cell)) owner ??= own;
  }
  return owner;
}

interface Sample {
  delimiter: string;
  /** The rows with something in them. */
  data: string[][];
  /** Where the sample ends in the file. */
  end: number;
}

/**
 * Whether the rows are the same when only this line end ends one. Those at the
 * end of the file do not count, since no row comes after them. A quote error
 * proves nothing: the cell can go on over the line ends that follow.
 */
function hasNoOtherLineEnd(text: string, lineEnd: LineEnd, { delimiter, data, end }: Sample): boolean {
  let last = text.length;
  while (text[last - 1] === "\n" || text[last - 1] === "\r") last--;
  const only = Papa.parse<string[]>(text.slice(0, Math.min(end, last)), { delimiter, newline: lineEnd, skipEmptyLines: "greedy" });
  return only.errors.length === 0 && JSON.stringify(only.data) === JSON.stringify(data);
}

/**
 * The first rows of the file, split by each delimiter.
 *
 * A cell is a quoted one only under its own delimiter. Under another one, a line
 * break in it would end a row, and the pieces can look like good rows: in a file
 * with semicolons, `"Boston, MA\nAustin, TX"` gives two rows with a comma. So
 * when one delimiter shows that the file has a single kind of line end, no other
 * line break ends a row for any of them.
 */
function sampleRows(text: string): Sample[] {
  const lineEnd = lineEndOf(text);
  const samples = DELIMITERS.map((delimiter) => {
    const rows = readRows(text, { delimiter, lineEnd }, 0, { rows: SAMPLE_ROWS });
    const { data } = Papa.parse<string[]>(rows.text, { delimiter, newline: "\n", skipEmptyLines: "greedy" });
    return { delimiter, data, end: rows.end };
  });
  if (lineEnd === "\n" || !samples.some((sample) => hasNoOtherLineEnd(text, lineEnd, sample))) return samples;
  return DELIMITERS.map((delimiter) => {
    const { data, meta } = Papa.parse<string[]>(text, {
      delimiter,
      newline: lineEnd,
      preview: SAMPLE_ROWS,
      skipEmptyLines: "greedy",
      // The fast mode splits the whole file before it looks at `preview`.
      fastMode: false,
    });
    return { delimiter, data, end: meta.cursor };
  });
}

/**
 * The delimiter that splits the most rows into the same number of columns. When
 * two split as many, the one with more of `columnNames` in its header wins, and
 * then the one with more columns: in `Name,Tags (a; b; c)` above `Ann,x; y; z`
 * only the names tell that the comma is right. The header is the first row that
 * any delimiter splits, the same row for each of them, or a row of data could be
 * taken for it. A title with no delimiter in it is passed over; under one that
 * has a delimiter the names do not count. The header row that the user chooses
 * plays no part, or the file could be split in another way than the user saw.
 *
 * A delimiter that breaks a quoted cell is passed over. But when the delimiter of that cell
 * splits less than half as many rows, it was no cell: in a file with tabs, the
 * names `Width, "` and `Height, "` side by side look like one. Papa Parse's own
 * guess counts a trailing blank line, and so misses the delimiter of small
 * two-column files.
 */
export function detectDelimiter(text: string, columnNames: readonly string[] = []): string {
  const known = new Set(columnNames.map(nameIdentity).filter(Boolean));
  const splits = sampleRows(text);
  const headerIndex = Math.min(...splits.flatMap(({ data }) => {
    const index = data.findIndex((row) => row.length > 1);
    return index < 0 ? [] : [index];
  }));
  const found = splits.map(({ delimiter, data, end }) => {
    const counts = new Map<number, number>();
    for (const row of data) if (row.length > 1) counts.set(row.length, (counts.get(row.length) ?? 0) + 1);
    let best = { share: 0, width: 1 };
    for (const [width, count] of counts) {
      const share = count / data.length;
      if (share > best.share || (share === best.share && width > best.width)) best = { share, width };
    }
    const names = (data[headerIndex] ?? []).filter((cell) => known.has(nameIdentity(cell))).length;
    return { delimiter, ...best, names, end };
  }).sort((a, b) => b.share - a.share || b.names - a.names || b.width - a.width);

  const good = found.find(({ delimiter, share, end }) => {
    if (share === 0) return false;
    const owner = brokenCellOwner(text, end, delimiter);
    return !owner || found.some((other) => other.delimiter === owner && other.share < share / 2);
  });
  return (good ?? found[0]).delimiter;
}

/** Parses in slices and hands control back between them, so the page stays responsive. */
async function parseCsvText(text: string, { say }: Language, columnNames?: readonly string[]): Promise<unknown[][]> {
  const delimiter = detectDelimiter(text, columnNames);
  const format = { delimiter, lineEnd: lineEndOf(text) };
  const grid: unknown[][] = [];
  for (let start = 0; start < text.length; ) {
    const slice = readRows(text, format, start, { chars: SLICE_CHARS });
    const { data, errors } = Papa.parse<string[]>(slice.text, { delimiter, newline: "\n" });
    const quoteError = errors.find((e) => e.type === "Quotes");
    if (quoteError) {
      throw new Error(say("fileStrayQuote", { row: String(grid.length + (quoteError.row ?? 0) + 1) }));
    }
    // Papa Parse gives an empty row for the nothing after the last line end.
    if (slice.text.endsWith("\n")) data.pop();
    for (const row of data) grid.push(row);
    start = slice.end;
    if (start < text.length) await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return grid;
}

interface RawTable {
  type: "csv" | "excel";
  sheetName?: string;
  grid: unknown[][];
  previews: (skipped: ReadonlySet<number>) => SheetPreview[];
}

async function readCsvTable(file: File, language: Language, columnNames?: readonly string[]): Promise<RawTable> {
  const text = await decodeText(new Uint8Array(await readFile(file, language)));
  const grid = await parseCsvText(text, language, columnNames);
  return { type: "csv", grid, previews: (skipped) => [previewOf(grid.length, (i) => grid[i], skipped)] };
}

async function readExcelTable(file: File, language: Language, sheetName?: string): Promise<RawTable> {
  if (file.size > EXCEL.MAX_FILE_MB * 1024 * 1024) {
    const { say, megabytes } = language;
    throw new Error(say("fileExcelTooLarge", { size: megabytes(file.size), limit: String(EXCEL.MAX_FILE_MB) }));
  }
  const [{ readExcelContent }, buffer] = await Promise.all([import("./readExcel"), readFile(file, language)]);
  return { type: "excel", ...readExcelContent(new Uint8Array(buffer), sheetName, language) };
}

const toImportedData = (file: File, table: RawTable, maxRows?: number, options?: ParseOptions): ImportedData =>
  gridToImportedData(
    table.grid,
    { name: file.name, type: table.type, sheetName: table.sheetName },
    maxRows,
    options
  );

export const parseCSV = async (file: File, maxRows?: number, options?: ParseOptions): Promise<ImportedData> =>
  toImportedData(
    file,
    await readCsvTable(file, options?.language ?? ENGLISH, options?.columnNames),
    maxRows,
    options
  );

export const parseExcel = async (file: File, maxRows?: number, options?: ParseOptions): Promise<ImportedData> =>
  toImportedData(
    file,
    await readExcelTable(file, options?.language ?? ENGLISH, options?.sheetName),
    maxRows,
    options
  );

export interface FirstRead {
  /** The sheets the user can choose from. A CSV file counts as one. */
  sheets: SheetPreview[];
  /** The sheet that was read. */
  sheetName?: string;
  /** Not set when that sheet cannot be imported; `error` then says why. */
  data?: ImportedData;
  error?: UnusableTableError;
}

/** Reads a new file with the default sheet and header row, and notes what else is in it. */
export async function readNewFile(
  file: File,
  isCSV: boolean,
  maxRows?: number,
  options?: ParseOptions
): Promise<FirstRead> {
  const language = options?.language ?? ENGLISH;
  const table = isCSV
    ? await readCsvTable(file, language, options?.columnNames)
    : await readExcelTable(file, language);
  const found = { sheets: table.previews(new Set(options?.skipRows ?? [])), sheetName: table.sheetName };
  try {
    return { ...found, data: toImportedData(file, table, maxRows, options) };
  } catch (error) {
    if (error instanceof UnusableTableError) return { ...found, error };
    throw error;
  }
}

function readFile(file: File, { say }: Language): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(new Error(say("fileUnreadable")));
    reader.readAsArrayBuffer(file);
  });
}
