import { describe, it, expect } from "vitest";
import { formatDate, inferDateOrder, parseBoolean, parseDateInFormat, parseFlexibleDate, parseNumber } from "./coerce";

const iso = (v: unknown, ...rest: [string?, ("dmy" | "mdy")?]) => {
  const d = parseFlexibleDate(v, ...rest);
  return d && formatDate(d);
};

describe("parseNumber", () => {
  it.each([
    ["1020.5", 1020.5], [" 42 ", 42], ["-3", -3], ["+3", 3], [".5", 0.5], ["1e3", 1000],
    ["1,234", 1234], ["1,234,567.89", 1234567.89], ["1.234,56", 1234.56], ["1.234.567", 1234567],
    ["12,5", 12.5], ["1 234,50", 1234.5], ["1\u00a0234", 1234], ["1'234.50", 1234.5],
    ["$1,200.00", 1200], ["-$5", -5], ["€ 9,99", 9.99], ["100 €", 100], ["(1,200.50)", -1200.5], [7, 7],
  ])("reads %j as %d", (input, expected) => expect(parseNumber(input)).toBe(expected));

  it.each(["", "  ", "abc", "12abc", "1,23,456", "0x10", "1.2.3", "Infinity", "12345678901234567890", null, true, NaN])(
    "rejects %j", (input) => expect(parseNumber(input)).toBeNull()
  );
});

describe("parseBoolean", () => {
  it("reads common spellings", () => {
    for (const v of ["true", "Yes", " Y ", "1", "T", true, 1]) expect(parseBoolean(v)).toBe(true);
    for (const v of ["false", "NO", "n", "0", "F", false, 0]) expect(parseBoolean(v)).toBe(false);
  });
  it("does not guess", () => {
    for (const v of ["maybe", "", "2", null, "active"]) expect(parseBoolean(v)).toBeNull();
  });
});

describe("parseFlexibleDate", () => {
  it.each([
    ["2024-01-15", "2024-01-15"], ["2024-1-5", "2024-01-05"], ["2024/01/15", "2024-01-15"],
    ["2024-01-15T23:30:00Z", "2024-01-15"], ["2024-01-15T00:30:00+05:00", "2024-01-15"], ["2024-01-15 10:20:30.123", "2024-01-15"],
    ["20240115", "2024-01-15"], ["15/01/2024", "2024-01-15"], ["15.01.2024", "2024-01-15"], ["01/15/2024", "2024-01-15"],
    ["1/2/99", "1999-02-01"], ["01/15/2024 3:45 PM", "2024-01-15"],
    ["15 Jan 2024", "2024-01-15"], ["15-Jan-24", "2024-01-15"], ["Jan 15, 2024", "2024-01-15"],
    ["January 15th, 2024", "2024-01-15"], ["Monday, January 15, 2024", "2024-01-15"], ["1 Sept 2024", "2024-09-01"],
    ["29/02/2024", "2024-02-29"],
  ])("reads %j", (input, expected) => expect(iso(input)).toBe(expected));

  it.each(["", "abc", "Item 5", "45306", "31/02/2024", "2024-02-30", "29/02/2023", "2024-13-01", "13/13/2024", "32 Jan 2024", "12"])(
    "rejects %j", (input) => expect(iso(input)).toBeNull()
  );

  it("uses the given order only for dates valid both ways", () => {
    expect(iso("03/04/2024")).toBe("2024-04-03");
    expect(iso("03/04/2024", undefined, "mdy")).toBe("2024-03-04");
    expect(iso("25/12/2024", undefined, "mdy")).toBe("2024-12-25");
  });

  it("reads Excel serial numbers only from Excel files", () => {
    expect(iso(45306, "excel")).toBe("2024-01-15");
    expect(iso(-5, "excel")).toBeNull();
    expect(iso(20240115)).toBe("2024-01-15");
  });

  it("gives the same calendar day in every time zone", () => {
    const before = process.env.TZ;
    for (const tz of ["Pacific/Kiritimati", "America/Los_Angeles", "Europe/Belgrade"]) {
      process.env.TZ = tz;
      expect(iso("Jan 15, 2024")).toBe("2024-01-15");
      expect(iso("15/01/2024")).toBe("2024-01-15");
    }
    process.env.TZ = before;
  });
});

describe("inferDateOrder", () => {
  it("settles a column from one unambiguous value", () => {
    expect(inferDateOrder(["01/02/2024", "12/25/2024"])).toBe("mdy");
    expect(inferDateOrder(["01/02/2024", "25/12/2024"])).toBe("dmy");
  });
  it("does not decide without evidence or with conflicting evidence", () => {
    expect(inferDateOrder(["01/02/2024", "", null, "x"])).toBeNull();
    expect(inferDateOrder(["12/25/2024", "25/12/2024"])).toBeNull();
  });
});

describe("formatDate and parseDateInFormat", () => {
  it.each(["yyyy-MM-dd", "dd/MM/yyyy", "MM/dd/yyyy", "d MMM yyyy", "dd.MM.yy", "yyyyMMdd"])("round-trips %s", (format) => {
    const d = new Date(Date.UTC(2024, 2, 4));
    expect(parseDateInFormat(formatDate(d, format), format)?.getTime()).toBe(d.getTime());
  });
  it("is strict", () => {
    expect(parseDateInFormat("2024-03-04", "dd/MM/yyyy")).toBeNull();
    expect(parseDateInFormat("31/02/2024", "dd/MM/yyyy")).toBeNull();
  });
});
