/**
 * Parsing and formatting of single cell values. Everything here follows one
 * rule: when a value cannot be read with certainty it is reported as
 * unparseable (null), never guessed, so the user sees an error instead of
 * silently wrong data.
 */

export type DateOrder = "dmy" | "mdy";

export const DEFAULT_DATE_FORMAT = "yyyy-MM-dd";

// ── Booleans ─────────────────────────────────────────────────────────

const TRUE_VALUES = new Set(["true", "1", "yes", "y", "t"]);
const FALSE_VALUES = new Set(["false", "0", "no", "n", "f"]);

export function parseBoolean(value: unknown): boolean | null {
  if (typeof value === "boolean") return value;
  const s = String(value ?? "").trim().toLowerCase();
  if (TRUE_VALUES.has(s)) return true;
  if (FALSE_VALUES.has(s)) return false;
  return null;
}

// ── Numbers ──────────────────────────────────────────────────────────

const PLAIN_NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;
const COMMA_GROUPS = /^[+-]?\d{1,3}(,\d{3})+(\.\d+)?$/;
const DOT_GROUPS_WITH_DECIMAL = /^[+-]?\d{1,3}(\.\d{3})+,\d+$/;
const DOT_GROUPS = /^[+-]?\d{1,3}(\.\d{3}){2,}$/;
const DECIMAL_COMMA = /^[+-]?\d+,\d+$/;
const SPACE_GROUPS = /^[+-]?\d{1,3}([\s'’]\d{3})+([.,]\d+)?$/;
const CURRENCY = /^([+-]?)\s*[$€£¥]\s*|\s*[$€£¥]$/;

/**
 * Reads "1020.5", "1,020.50", "1.020,50", "1 020,50", "$1,020" and
 * "(1,020.50)". A single comma followed by exactly three digits ("1,234") is
 * read as a thousands separator. Returns null for anything else, including
 * integers too large to be represented exactly.
 */
export function parseNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;

  let s = value.trim();
  if (!s) return null;

  let negative = false;
  const accounting = /^\((.+)\)$/.exec(s);
  if (accounting) {
    negative = true;
    s = accounting[1].trim();
  }
  s = s.replace(CURRENCY, "$1").trim();

  let normalized: string;
  if (PLAIN_NUMBER.test(s)) normalized = s;
  else if (COMMA_GROUPS.test(s)) normalized = s.replace(/,/g, "");
  else if (DOT_GROUPS_WITH_DECIMAL.test(s)) normalized = s.replace(/\./g, "").replace(",", ".");
  else if (DOT_GROUPS.test(s)) normalized = s.replace(/\./g, "");
  else if (DECIMAL_COMMA.test(s)) normalized = s.replace(",", ".");
  else if (SPACE_GROUPS.test(s)) normalized = s.replace(/[\s'’]/g, "").replace(",", ".");
  else return null;

  const n = Number(normalized);
  if (!Number.isFinite(n)) return null;
  if (Number.isInteger(n) && !Number.isSafeInteger(n)) return null;
  return negative ? -n : n;
}

// ── Dates ────────────────────────────────────────────────────────────

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH_LABELS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_FULL = [
  "january", "february", "march", "april", "may", "june",
  "july", "august", "september", "october", "november", "december",
];

function monthFromName(name: string): number | null {
  const n = name.toLowerCase().replace(/\.$/, "");
  const full = MONTHS_FULL.indexOf(n);
  if (full >= 0) return full + 1;
  const short = MONTHS.indexOf(n === "sept" ? "sep" : n);
  return short >= 0 ? short + 1 : null;
}

function expandYear(raw: string): number {
  const y = Number(raw);
  if (raw.length > 2) return y;
  return y + (y < 50 ? 2000 : 1900);
}

/** Builds a UTC date, or null when the calendar day does not exist (31 Feb). */
function utcDate(year: number, month: number, day: number, h = 0, mi = 0, s = 0): Date | null {
  if (month < 1 || month > 12 || day < 1 || day > 31 || h > 23 || mi > 59 || s > 59) return null;
  const d = new Date(Date.UTC(2000, month - 1, day, h, mi, s));
  d.setUTCFullYear(year, month - 1, day);
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return d;
}

const pad = (n: number, len = 2): string => String(n).padStart(len, "0");

const FORMAT_TOKENS = /yyyy|yy|MMM|MM|M|dd|d/g;

/** Formats a UTC date. Tokens: yyyy, yy, MMM, MM, M, dd, d. */
export function formatDate(d: Date, output: string = DEFAULT_DATE_FORMAT): string {
  if (!d || isNaN(d.getTime())) return "";
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  return output.replace(FORMAT_TOKENS, (t) => {
    switch (t) {
      case "yyyy": return pad(y, 4);
      case "yy": return pad(y % 100);
      case "MMM": return MONTH_LABELS[m - 1];
      case "MM": return pad(m);
      case "M": return String(m);
      case "dd": return pad(day);
      default: return String(day);
    }
  });
}

const formatPatterns = new Map<string, { re: RegExp; tokens: string[] }>();

/** Strict inverse of formatDate: reads a value already written in `format`. */
export function parseDateInFormat(value: string, format: string): Date | null {
  let pattern = formatPatterns.get(format);
  if (!pattern) {
    const tokens: string[] = [];
    let source = "";
    let last = 0;
    for (const m of format.matchAll(FORMAT_TOKENS)) {
      source += format.slice(last, m.index).replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&");
      tokens.push(m[0]);
      source +=
        m[0] === "yyyy" ? "(\\d{4})"
        : m[0] === "MMM" ? "([A-Za-z]{3})"
        : m[0] === "M" || m[0] === "d" ? "(\\d{1,2})"
        : "(\\d{2})";
      last = (m.index ?? 0) + m[0].length;
    }
    source += format.slice(last).replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&");
    pattern = { re: new RegExp(`^${source}$`), tokens };
    formatPatterns.set(format, pattern);
  }
  const match = pattern.re.exec(value.trim());
  if (!match) return null;
  let y = NaN, mo = NaN, d = NaN;
  pattern.tokens.forEach((t, i) => {
    const raw = match[i + 1];
    if (t[0] === "y") y = expandYear(raw);
    else if (t === "MMM") mo = monthFromName(raw) ?? NaN;
    else if (t[0] === "M") mo = Number(raw);
    else d = Number(raw);
  });
  if ([y, mo, d].some(Number.isNaN)) return null;
  return utcDate(y, mo, d);
}

const NUMERIC_DATE = /^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4}|\d{2})(?:[ T,]+\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:\s*[ap]\.?m\.?)?)?$/i;
const YEAR_FIRST = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T]+(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(?:Z|[+-]\d{2}:?\d{2})?)?$/i;
const COMPACT = /^(\d{4})(\d{2})(\d{2})$/;
const DAY_MONTH_NAME = /^(?:[A-Za-z]{3,9},?\s+)?(\d{1,2})(?:st|nd|rd|th)?[\s\-/.]+([A-Za-z]{3,9})\.?[\s\-/.,]+(\d{4}|\d{2})$/;
const MONTH_NAME_DAY = /^(?:[A-Za-z]{3,9},?\s+)?([A-Za-z]{3,9})\.?[\s\-/.]+(\d{1,2})(?:st|nd|rd|th)?,?[\s\-/.]+(\d{4}|\d{2})$/;

const EXCEL_SERIAL_MIN = 1;
const EXCEL_SERIAL_MAX = 2958465; // 9999-12-31

function isExcelType(t?: string): boolean {
  return t === "excel" || t === "xlsx" || t === "xls";
}

/**
 * Reads the date notations found in real client files: ISO 8601 (with or
 * without a time), 2024/01/15, 20240115, 15/01/2024, 01/15/2024,
 * "15 Jan 2024", "January 15, 2024" and Excel serial numbers. Returns a UTC
 * date, or null when the text is not a date or the day does not exist.
 *
 * `order` only decides values that are valid both ways, such as 03/04/2024.
 */
export function parseFlexibleDate(
  value: unknown,
  sourceFileType?: string,
  order: DateOrder = "dmy"
): Date | null {
  if (value == null || value === "") return null;
  if (value instanceof Date) return isNaN(value.getTime()) ? null : value;

  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    if (Number.isInteger(value) && value >= 10000101 && value <= 99991231) {
      return parseFlexibleDate(String(value));
    }
    if (isExcelType(sourceFileType)) {
      if (value < EXCEL_SERIAL_MIN || value > EXCEL_SERIAL_MAX) return null;
      return new Date(Date.UTC(1899, 11, 30) + Math.round(value * 86400000));
    }
    const d = new Date(value);
    return isNaN(d.getTime()) ? null : d;
  }

  if (typeof value !== "string") return null;
  const s = value.trim();

  let m = YEAR_FIRST.exec(s);
  if (m) {
    return utcDate(+m[1], +m[2], +m[3], Number(m[4] ?? 0), Number(m[5] ?? 0), Number(m[6] ?? 0));
  }

  m = COMPACT.exec(s);
  if (m) return utcDate(+m[1], +m[2], +m[3]);

  m = NUMERIC_DATE.exec(s);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    const year = expandYear(m[3]);
    const monthFirst = a > 12 ? false : b > 12 ? true : order === "mdy";
    return monthFirst ? utcDate(year, a, b) : utcDate(year, b, a);
  }

  m = DAY_MONTH_NAME.exec(s);
  if (m) {
    const mo = monthFromName(m[2]);
    return mo ? utcDate(expandYear(m[3]), mo, +m[1]) : null;
  }

  m = MONTH_NAME_DAY.exec(s);
  if (m) {
    const mo = monthFromName(m[1]);
    return mo ? utcDate(expandYear(m[3]), mo, +m[2]) : null;
  }

  return null;
}

/**
 * Looks at a whole column and decides whether 03/04/2024 means 3 April or
 * March 4. One value such as 12/25/2024 proves the column is month first.
 * Returns null when nothing in the column settles it, or when it is mixed.
 */
export function inferDateOrder(values: Iterable<unknown>): DateOrder | null {
  let dmy = false;
  let mdy = false;
  for (const v of values) {
    if (typeof v !== "string") continue;
    const m = NUMERIC_DATE.exec(v.trim());
    if (!m) continue;
    const a = Number(m[1]);
    const b = Number(m[2]);
    if (a > 12 && b <= 12) dmy = true;
    else if (b > 12 && a <= 12) mdy = true;
    if (dmy && mdy) return null;
  }
  return dmy ? "dmy" : mdy ? "mdy" : null;
}
