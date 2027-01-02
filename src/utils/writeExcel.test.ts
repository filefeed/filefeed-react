import { describe, it, expect, vi } from "vitest";
import { SSF, read, utils, writeXLSX } from "xlsx";
import { textXlsx } from "./writeExcel";
import { parseExcel } from "./fileParsing";

// SheetJS writes text in another way when it finds the Buffer of Node, so it is loaded as in a browser.
await vi.hoisted(async () => {
  const { Buffer } = globalThis;
  Reflect.deleteProperty(globalThis, "Buffer");
  try {
    await import("xlsx");
  } finally {
    globalThis.Buffer = Buffer;
  }
});

const sheetName = (name: string) => read(textXlsx([["A"]], name), { type: "array" }).SheetNames[0];

describe("textXlsx", () => {
  it.each([
    "Size; color", "Size, color", "Size\tcolor", "Size\ncolor", 'The "code"', "<b>R&D</b>", "Città", "Име", "00042", "2024-01-15",
    "=1+1", "@name", "TRUE", "😀", "1020.5", "1,5", "1e5", "#N/A", "&amp;", "a\rb", "a\u0001b", "_x0041_", "_X000d_x0041__x005F_", "_x41_", "_xABCD\u0001", "👍🏽é",
  ])("keeps %j as text, in a header and in a row", async (text) => {
    const file = textXlsx([[text, "Other"], [null, text], [text, "x"]], "People");
    const sheet = read(file, { type: "array" }).Sheets.People;
    for (const cell of [sheet.A1, sheet.B2, sheet.A3]) expect([cell.t, cell.v, cell.f]).toEqual(["s", text, undefined]);
    expect(sheet.A2).toBeUndefined();
    const { headers, rows } = await parseExcel(new File([file], "a.xlsx"));
    expect({ headers, rows }).toEqual({ headers: [text, "Other"], rows: [{ [text]: "", Other: text }, { [text]: text, Other: "x" }] });
  });

  it.each([["cut \uD83D", "cut \uFFFD"], ["a\uD83Db", "a\uFFFDb"], ["a\uDE00b", "a\uFFFDb"], ["\uD83D😀", "\uFFFD😀"]])(
    "writes the half of an emoji in %j as the sign for an unknown character, and keeps the rest",
    async (text, expected) => {
      const file = new File([textXlsx([["Note", "Next"], [text, "x"]], "People")], "a.xlsx");
      expect((await parseExcel(file)).rows).toEqual([{ Note: expected, Next: "x" }]);
    }
  );

  it("writes a line break of Windows as the one that Excel has", () => {
    const book = read(textXlsx([["one\r\ntwo\nthree"]], "People"), { type: "array", bookFiles: true });
    expect(book.Sheets.People.A1.v).toBe("one\ntwo\nthree");
    // The reader hides a CR. A program that does not know the mark for one would show "_x000d_".
    const { files } = book as unknown as { files: Record<string, { content: Uint8Array }> };
    expect(new TextDecoder().decode(Uint8Array.from(files["xl/sharedStrings.xml"].content))).toContain(">one\ntwo\nthree</t>");
  });

  describe("with text columns", () => {
    const rows = [[], ["ID", "Sum", "Zip"], ["00042", "1020.5", null], [null, null, "&amp;"], ["", "x", "_x0041_"]];
    const file = () => textXlsx(rows, "People", new Set(["ID", "Zip", "Not in the file"]));

    it("gives every cell of them the format Text, also a blank one, and no other cell", () => {
      const sheet = read(file(), { type: "array", cellNF: true, sheetStubs: true }).Sheets.People;
      const formats = (column: string) => [2, 3, 4, 5].map((row) => sheet[`${column}${row}`]?.z);
      expect([formats("A"), formats("C")]).toEqual([["@", "@", "@", "@"], ["@", "@", "@", "@"]]);
      expect(formats("B")).toEqual(["General", "General", undefined, "General"]);
      expect([sheet.A4, sheet.C3].map((c) => [c.t, c.v])).toEqual([["z", undefined], ["z", undefined]]);
    });

    /** The number of the format of each column: 49 is Text in Excel, 0 is General, which a column with no style has. */
    const columnFormats = (bytes: ArrayBuffer) => {
      const { files } = read(bytes, { type: "array", bookFiles: true }) as unknown as { files: Record<string, { content: Uint8Array }> };
      const all = (path: string, selector: string, name: string) => {
        const xml = new TextDecoder().decode(Uint8Array.from(files[path].content));
        return [...new DOMParser().parseFromString(xml, "text/xml").querySelectorAll(selector)].map((e) => e.getAttribute(name));
      };
      const formats = all("xl/styles.xml", "cellXfs > xf", "numFmtId");
      return all("xl/worksheets/sheet1.xml", "cols > col", "style").map((style) => formats[Number(style)]);
    };

    it("gives the columns the format too, for the rows that the user adds below", () => {
      expect(columnFormats(file())).toEqual(["49", "0", "49"]);
      expect(read(file(), { type: "array", cellStyles: true }).Sheets.People["!cols"]!.map((c) => c.wch)).toEqual([12, 12, 12]);
    });

    it("gives them the format also after a file of LibreOffice, which has General under a second number", async () => {
      const template = () => textXlsx([["Sum", "ID"]], "People", new Set(["ID"]));
      const book = { ...utils.book_new(), SSF: { 0: "General", 164: "General" } };
      utils.book_append_sheet(book, utils.aoa_to_sheet([["Sum"], [1]]), "People");
      await parseExcel(new File([writeXLSX(book, { type: "array" })], "libre.xlsx"));
      expect(SSF.get_table()[164]).toBe("General");
      const bytes = template();
      expect(columnFormats(bytes)).toEqual(["0", "49"]);
      const { A1, B1 } = read(bytes, { type: "array", cellNF: true }).Sheets.People;
      expect([A1.z, B1.z]).toEqual(["General", "@"]);
    });

    it("keeps every value, and has no row more", async () => {
      const { headers, rows: back } = await parseExcel(new File([file()], "a.xlsx"));
      expect(headers).toEqual(["ID", "Sum", "Zip"]);
      expect(back).toEqual([
        { ID: "00042", Sum: "1020.5", Zip: "" },
        { ID: "", Sum: "", Zip: "&amp;" },
        { ID: "", Sum: "x", Zip: "_x0041_" },
      ]);
    });
  });

  it("does not write a cell with more text than Excel takes", () => {
    expect(() => textXlsx([["a".repeat(32_767)]], "People")).not.toThrow();
    expect(() => textXlsx([["a".repeat(32_768)]], "People")).toThrow();
  });

  it("packs the file", () => {
    const rows = Array.from({ length: 1000 }, (_, i) => [`Row number ${i}`, "The same text in every row"]);
    expect(textXlsx(rows, "People").byteLength).toBeLessThan(60_000);
  });

  it("takes the widths of the columns from the headers, also below empty rows", () => {
    const book = read(textXlsx([[], ["Name", "a".repeat(20), "b".repeat(90)], ["x".repeat(30), "", ""]], "P"), { type: "array", cellStyles: true });
    expect(book.Sheets.P["!cols"]!.map((c) => c.wch)).toEqual([12, 22, 40]);
  });

  it.each([
    ["People", "People"],
    ["Лица", "Лица"],
    ["Orders/returns [2027]: all?", "Orders returns  2027   all"],
    ["'Quoted'", "Quoted"],
    ["A name that is longer than Excel allows", "A name that is longer than Exce"],
    [`${"a".repeat(30)}😀`, "a".repeat(30)],
    ["Team \uD83D", "Team"],
    ["History", "Sheet1"],
    ["??", "Sheet1"],
    ["", "Sheet1"],
  ])("makes a sheet name that Excel takes from %j", (name, expected) => {
    expect(sheetName(name)).toBe(expected);
  });
});
