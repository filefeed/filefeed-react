import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { downloadTable, fileColumns, toCsv } from "./csvFile";
import { EXCEL } from "../constants";
import { parseCSV } from "./fileParsing";
import type { FieldConfig, SheetConfig } from "../types";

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

  it("gives a CSV when the Excel file is too large to be read back", async () => {
    Object.assign(EXCEL, { MAX_FILE_MB: 0.001 });
    expect(await nameOf()).toBe("people-errors.csv");
  });

  it("gives a CSV when a cell has more text than Excel takes", async () => {
    const long = "a".repeat(32_768);
    expect(await nameOf([["Name"], [long]])).toBe("people-errors.csv");
    expect(saved[0].blob.size).toBeGreaterThan(long.length);
  });

  it.each(["rows.csv", "rows.XLSX", "rows"])("gives the file the extension of its content when the name is %j", async (fileName) => {
    expect(await nameOf(TABLE, fileName)).toBe("rows.xlsx");
  });
});
