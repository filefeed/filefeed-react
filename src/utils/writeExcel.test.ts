import { describe, it, expect } from "vitest";
import { read } from "xlsx";
import { headerRowXlsx } from "./writeExcel";
import { parseExcel } from "./fileParsing";

const sheetName = (name: string) => read(headerRowXlsx(["A"], name), { type: "array" }).SheetNames[0];

describe("headerRowXlsx", () => {
  it.each([
    "Size; color", "Size, color", "Size\tcolor", "Size\ncolor", 'The "code"', "<b>R&D</b>", "Città", "Име", "00042", "2024-01-15",
    "=1+1", "@name", "TRUE", "😀",
  ])("keeps %j as one column", async (label) => {
    const data = await parseExcel(new File([headerRowXlsx([label, "Other"], "People")], "a.xlsx")).catch((e: Error) => e);
    // A file with headers only is not imported, so the cells are looked at too.
    expect(data).toMatchObject({ message: "The file has column headers but no rows of data." });
    const sheet = read(headerRowXlsx([label, "Other"], "People"), { type: "array" }).Sheets.People;
    expect([sheet.A1.t, sheet.A1.v, sheet.A1.f, sheet.B1.v]).toEqual(["s", label, undefined, "Other"]);
  });

  it.each([
    ["People", "People"],
    ["Лица", "Лица"],
    ["Orders/returns [2027]: all?", "Orders returns  2027   all"],
    ["'Quoted'", "Quoted"],
    ["A name that is longer than Excel allows", "A name that is longer than Exce"],
    [`${"a".repeat(30)}😀`, "a".repeat(30)],
    ["History", "Sheet1"],
    ["??", "Sheet1"],
    ["", "Sheet1"],
  ])("makes a sheet name that Excel takes from %j", (name, expected) => {
    expect(sheetName(name)).toBe(expected);
  });
});
