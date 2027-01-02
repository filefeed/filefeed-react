import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { read, utils } from "xlsx";
import { downloadTable, fileColumns, toCsv } from "./csvFile";
import { EXCEL } from "../constants";
import { parseCSV } from "./fileParsing";
import type { FieldConfig, SheetConfig } from "../types";

const writer = vi.hoisted(() => ({ loads: 0 }));
vi.mock("./writeExcel", async (load) => {
  const { textXlsx } = await load<typeof import("./writeExcel")>();
  return {
    // Counts in the line that loads the writer.
    get textXlsx() {
      writer.loads++;
      return textXlsx;
    },
  };
});

const field = (key: string, label: string): FieldConfig => ({ key, label, type: "string" });
/** `saved` is a list of [source, target]. */
const sheet = (fields: FieldConfig[], saved?: [string, string][]): SheetConfig => ({
  name: "People",
  slug: "people",
  fields,
  ...(saved && { pipelineMappings: { fieldMappings: saved.map(([source, target]) => ({ source, target })) } }),
});
const headers = (...args: Parameters<typeof sheet>) => fileColumns(sheet(...args)).map((c) => c.header);

describe("fileColumns", () => {
  it("uses the labels in the order of the config, with no mark for a required field", () => {
    expect(headers([{ ...field("b", "Last name"), required: true }, field("a", "First name")])).toEqual([
      "Last name",
      "First name",
    ]);
  });

  it("uses the key when there is no label", () => {
    expect(headers([field("email", ""), field("name", "  ")])).toEqual(["email", "name"]);
  });

  it("uses the source of a saved mapping", () => {
    expect(headers([field("a", "First name"), field("b", "Last name")], [["Surname", "b"]])).toEqual([
      "First name",
      "Surname",
    ]);
  });

  it("gives a saved source to its own field when an earlier label is the same", () => {
    expect(headers([field("work", "Email"), field("home", "Other email")], [["Email", "home"]])).toEqual([
      "work",
      "Email",
    ]);
  });

  it("has one column for a source that fills two fields", () => {
    const fields = [field("a", "A"), field("b", "B"), field("c", "C")];
    expect(fileColumns(sheet(fields, [["Name", "c"], ["Name", "a"]]))).toEqual([
      { header: "Name", fields: [fields[0], fields[2]] },
      { header: "B", fields: [fields[1]] },
    ]);
  });

  it("never repeats a header", () => {
    const same = (key: string) => field(key, "Email");
    expect(headers([same("a"), same("b")])).toEqual(["Email", "b"]);
    expect(headers([field("x", "b"), same("a"), same("b")])).toEqual(["b", "Email", "b_2"]);
    expect(headers([field("x", "b"), field("y", "b_2"), same("a"), same("b")])).toEqual(["b", "b_2", "Email", "b_3"]);
    expect(headers([same("a"), field("b", " Email ")])).toEqual(["Email", "b"]);
  });

  it("reads a saved mapping as the importer does", () => {
    const fields = [field("a", "A"), field("b", "B")];
    // The first one for a field counts, and a field that no longer exists does not.
    expect(headers(fields, [["One", "a"], ["Two", "a"], ["B", "gone"]])).toEqual(["One", "B"]);
    // A source that is said to be something else is no header for the field with that label.
    expect(headers(fields, [["One", "a"], ["B", "a"]])).toEqual(["One", "b"]);
    expect(headers(fields, [["B", ""]])).toEqual(["A", "b"]);
    // No header is ever read as one of these.
    expect(headers(fields, [["", "a"], [" Two ", "b"]])).toEqual(["A", "B"]);
  });
});

describe("toCsv", () => {
  it("writes commas, quotes and line breaks so that they are read back", () => {
    expect(toCsv([["Last, first", 'The "code"', "Plain"]])).toBe('"Last, first","The ""code""","Plain"');
  });

  it.each(["Size; color", "Size | color", "Size\tcolor", "Size, color", "Size\ncolor"])("keeps %j as one column", async (label) => {
    const data = await parseCSV(new File([toCsv([[label], ["x"]])], "a.csv"));
    expect(data.headers).toEqual([label]);
  });

  it("keeps its columns when a label and the value below it have the same semicolons", async () => {
    const data = await parseCSV(new File([toCsv([["Name", "Tags (a; b; c)"]]), '\r\nAnn,"x; y; z"'], "a.csv"));
    expect(data.rows).toEqual([{ Name: "Ann", "Tags (a; b; c)": "x; y; z" }]);
  });
});

describe("downloadTable", () => {
  const limits = { ...EXCEL };
  const original = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
  let saved: { name: string; blob: Blob }[] = [];
  beforeEach(() => {
    saved = [];
    writer.loads = 0;
    let latest: Blob;
    // jsdom has neither of the two.
    URL.createObjectURL = (blob: Blob) => {
      latest = blob;
      return "blob:test";
    };
    URL.revokeObjectURL = () => {};
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      saved.push({ name: this.download, blob: latest });
    });
  });
  afterEach(() => {
    URL.createObjectURL = original.create;
    URL.revokeObjectURL = original.revoke;
    Object.assign(EXCEL, limits);
  });

  const TABLE = [["Name", "Errors"], ["Ann", "No"], [null, "No"]];
  const nameOf = async (rows = TABLE, fileName = "people-errors.xlsx") => {
    await downloadTable(rows, { name: "People", slug: "people", fields: [] }, fileName);
    expect(saved).toHaveLength(1);
    return saved[0].name;
  };

  it("counts every cell of the table for the limit of an Excel file", async () => {
    Object.assign(EXCEL, { MAX_CELLS_TO_WRITE: 6 });
    expect(await nameOf()).toBe("people-errors.xlsx");
    saved = [];
    expect(await nameOf([...TABLE, [], ["Bob", "No"]])).toBe("people-errors.csv");
  });

  it("counts the text of every cell for the limit of an Excel file", async () => {
    // "Name", "Errors", "Ann", "No" and "No" are 17 bytes.
    Object.assign(EXCEL, { MAX_TEXT_BYTES_TO_WRITE: 17 });
    expect(await nameOf()).toBe("people-errors.xlsx");
    saved = [];
    expect(await nameOf([...TABLE, [null, "!"]])).toBe("people-errors.csv");
  });

  it.each([["a", 1], ["\x7f", 1], ["\x80", 2], ["ж", 2], ["\u07ff", 2], ["\u0800", 3], ["中", 3]])("counts %j as the bytes that it has in the file", async (text, bytes) => {
    expect(new TextEncoder().encode(text)).toHaveLength(bytes);
    Object.assign(EXCEL, { MAX_TEXT_BYTES_TO_WRITE: bytes });
    expect(await nameOf([[text]])).toBe("people-errors.xlsx");
    saved = [];
    Object.assign(EXCEL, { MAX_TEXT_BYTES_TO_WRITE: bytes - 1 });
    expect(await nameOf([[text]])).toBe("people-errors.csv");
  });

  it("does not load the writer for a million cells with 60 characters", async () => {
    const row = Array<string>(20).fill("x".repeat(60));
    expect(await nameOf(Array<string[]>(50_000).fill(row))).toBe("people-errors.csv");
    expect(writer.loads).toBe(0);
    saved = [];
    await nameOf();
    expect(writer.loads).toBe(1);
  });

  it("gives a CSV when the Excel file is too large to be read back", async () => {
    Object.assign(EXCEL, { MAX_FILE_MB: 0.001 });
    expect(await nameOf()).toBe("people-errors.csv");
  });

  it("gives a CSV when a cell has more text than Excel takes", async () => {
    const long = "a".repeat(32_768);
    expect(await nameOf([["Name"], [long]])).toBe("people-errors.csv");
    expect(saved[0].blob.size).toBeGreaterThan(long.length);
  });

  describe("the format Text, which keeps the zeros of `00051`", () => {
    const typed = (key: string, type: FieldConfig["type"]): FieldConfig => ({ ...field(key, key), type });
    const textColumnsOf = async (rows: (string | null)[][], config: SheetConfig) => {
      await downloadTable(rows, config, "people.xlsx");
      const bytes = await new Promise<ArrayBuffer>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as ArrayBuffer);
        reader.readAsArrayBuffer(saved[0].blob);
      });
      const cells = read(bytes, { type: "array", cellNF: true, sheetStubs: true }).Sheets.People;
      return rows[0].filter((_, c) => cells[utils.encode_cell({ r: rows.length - 1, c })]?.z === "@");
    };

    it("is on the columns with text, and not where Excel has to read a number, a date or a yes or no", async () => {
      const types = ["string", "number", "email", "date", "boolean", "phone", "enum"] as const;
      const config = sheet(types.map((type) => typed(type, type)));
      const names = [...types, "Errors"];
      expect(await textColumnsOf([names, names.map(() => null)], config)).toEqual(["string", "email", "phone", "enum"]);
    });

    it("finds a column by its header in the file, also when other columns are left out", async () => {
      const config = sheet([typed("sum", "number"), typed("id", "string"), typed("zip", "string")], [["Postcode", "zip"]]);
      expect(await textColumnsOf([["Postcode", "sum", "Errors"], ["00042", "x", "No"]], config)).toEqual(["Postcode"]);
    });

    it("is not on a column that also fills a number or a date", async () => {
      const config = sheet(
        [typed("id", "string"), typed("sum", "number"), typed("a", "string"), typed("b", "email")],
        [["Both", "id"], ["Both", "sum"], ["Texts", "a"], ["Texts", "b"]]
      );
      expect(await textColumnsOf([["Both", "Texts"], ["1", "2"]], config)).toEqual(["Texts"]);
    });
  });

  it.each(["rows.csv", "rows.XLSX", "rows"])("gives the file the extension of its content when the name is %j", async (fileName) => {
    expect(await nameOf(TABLE, fileName)).toBe("rows.xlsx");
  });
});
