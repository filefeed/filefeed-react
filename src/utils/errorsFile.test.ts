import { describe, expect, it, vi } from "vitest";
import { errorRowsTable, errorsHeader } from "./errorsFile";
import { toCsv } from "./csvFile";
import type { TextRow } from "./csvFile";
import { parseCSV, parseExcel } from "./fileParsing";
import { textXlsx } from "./writeExcel";
import { createWorkbookStore } from "../stores/workbookStore";
import type { DataRow, FieldConfig, ProcessingOptions, SheetConfig } from "../types";

const field = (key: string, label: string, rest: Partial<FieldConfig> = {}): FieldConfig => ({ key, label, type: "string", ...rest });
/** `saved` is a list of [source, target]. */
const sheet = (fields: FieldConfig[], saved?: [string, string][]): SheetConfig => ({
  name: "People",
  slug: "people",
  fields,
  ...(saved && { pipelineMappings: { fieldMappings: saved.map(([source, target]) => ({ source, target })) } }),
});
const bad = (data: Record<string, unknown>, ...messages: string[]): DataRow => ({
  id: "row-0",
  data,
  errors: (messages.length ? messages : ["No"]).map((message) => ({ row: 0, field: "", message, severity: "error" })),
  isValid: false,
});

type Kind = "xlsx" | "csv";
/** Reads the lines the way the importer reads a file the user drops. */
async function readBack(kind: Kind, lines: TextRow[], config: SheetConfig, processing: ProcessingOptions = {}) {
  const options = { ...processing, errorsHeader: errorsHeader(config) };
  const data = kind === "xlsx"
    ? await parseExcel(new File([textXlsx(lines, config.name)], "errors.xlsx"), undefined, options)
    : await parseCSV(new File([toCsv(lines)], "errors.csv"), undefined, options);
  const store = createWorkbookStore();
  store.getState().setConfig({ name: "People", sheets: [config], processing });
  store.getState().setImportedData(data);
  await vi.waitFor(() => expect(store.getState().isLoading).toBe(false));
  const mapping = store.getState().mappingState;
  await store.getState().processDataChunked();
  return { mapping, rows: store.getState().processedData.map((r) => r.data) };
}

describe("errorsHeader", () => {
  it.each<[string, SheetConfig]>([
    ["Errors", sheet([field("name", "Name"), field("error", "Error")])],
    ["Errors 2", sheet([field("notes", "Errors")])],
    ["Errors 2", sheet([field("errors", "Notes")])],
    ["Errors 2", sheet([field("notes", "Notes", { alternativeNames: ["ERRORS"] })])],
    ["Errors 2", sheet([field("notes", "Notes")], [["errors:", "notes"]])],
    ["Errors", sheet([field("notes", "Notes")], [["Errors", ""]])],
    ["Errors 3", sheet([field("errors", "Notes"), field("more", "Errors_2")])],
  ])("is %s", (header, config) => {
    expect(errorsHeader(config)).toBe(header);
  });
});

describe("errorRowsTable", () => {
  const name = field("name", "Name");
  const age = field("age", "Age", { type: "number" });

  it("has the headers, only the rows with errors, and every message of each", () => {
    const rows = [
      bad({ name: "Ann", age: "x" }, "Age must be a valid number", "Name is taken"),
      { ...bad({ name: "Bob", age: 7 }), errors: [], isValid: true },
      bad({ name: null, age: 1020.5 }, "Name is required"),
    ];
    expect(errorRowsTable(rows, sheet([name, age]), [name, age])).toEqual([
      ["Name", "Age", "Errors"],
      ["Ann", "x", "Age must be a valid number; Name is taken"],
      [null, "1020.5", "Name is required"],
    ]);
  });

  it("writes yes or no values as the grid shows them, and puts no mark before a formula sign", () => {
    const fields = [field("on", "On", { type: "boolean" }), name];
    expect(errorRowsTable([bad({ on: false, name: "=1+1" })], sheet(fields), fields)[1]).toEqual(["false", "=1+1", "No"]);
  });

  it("leaves out fields that the grid does not show, and names the rest as if they were there", () => {
    const home = field("home", "Email");
    const config = sheet([field("work", "Email"), home]);
    expect(errorRowsTable([bad({ work: null, home: "h@x" })], config, [home])).toEqual([["home", "Errors"], ["h@x", "No"]]);
  });

  it("takes the value of a shared source from the first of its fields in the grid", () => {
    const login = field("login", "Login");
    const email = field("email", "Email");
    const config = sheet([login, email], [["Mail", "email"], ["Mail", "login"]]);
    const rows = [bad({ login: "old", email: "edited" })];
    expect(errorRowsTable(rows, config, [login, email])).toEqual([["Mail", "Errors"], ["old", "No"]]);
    expect(errorRowsTable(rows, config, [email])).toEqual([["Mail", "Errors"], ["edited", "No"]]);
  });

  it("writes a date the grid can read as yyyy-MM-dd, and any other text as it is", () => {
    const us = field("us", "US", { type: "date" });
    const own = field("own", "Own", { type: "date", format: { output: "dd/MM/yyyy" } });
    const rows = [bad({ us: "04/03/2026", own: "04/03/2026" }), bad({ us: "13/13/2026", own: "soon" })];
    expect(errorRowsTable(rows, sheet([us, own]), [us, own], { dateOutputFormat: "MM/dd/yyyy" }).slice(1)).toEqual([
      ["2026-04-03", "2026-03-04", "No"],
      ["13/13/2026", "soon", "No"],
    ]);
  });

  it.each([
    [[1, 2], [[], [], ["Name", "Errors"], ["Ann", "No"], ["Bob", "No"]]],
    [[2, 4, 9], [["Name", "Errors"], [], ["Ann", "No"], [], ["Bob", "No"]]],
  ])("keeps the rows %j empty", (skipRows, lines) => {
    expect(errorRowsTable([bad({ name: "Ann" }), bad({ name: "Bob" })], sheet([name]), [name], { skipRows })).toEqual(lines);
  });
});

describe.each<Kind>(["xlsx", "csv"])("a file (%s) with the errors column left in", (kind) => {
  const data = { name: "Ann", notes: "late" };
  const lines = (config: SheetConfig, shown = config.fields) => errorRowsTable([bad(data)], config, shown);

  it("keeps commas, quotes and line breaks", async () => {
    const config = sheet([field("name", "Name, full"), field("notes", "Notes")]);
    const rows = [{ name: 'Last, "first"', notes: "one\r\ntwo\nthree; four" }, { name: '";"', notes: '"' }];
    const table = errorRowsTable(rows.map((r) => bad(r, 'Not "ok", no')), config, config.fields);
    // A line break in an Excel cell is always a LF.
    const back = kind === "csv" ? rows : [{ ...rows[0], notes: "one\ntwo\nthree; four" }, rows[1]];
    expect((await readBack(kind, table, config)).rows).toEqual(back);
  });

  it("keeps every value that a spreadsheet would change", async () => {
    const config = sheet([field("id", "ID"), field("born", "Born", { type: "date" }), field("sum", "Sum", { type: "number" }), field("code", "Code")]);
    const rows = [
      { id: "00042", born: "2026-04-03", sum: 1020.5, code: "=1+1" },
      { id: "1e5", born: "soon", sum: "1.2.3", code: "1-2" },
      { id: null, born: null, sum: null, code: "_x0041_" },
      { id: "12345678901234567890", born: "1899-12-31", sum: -0.000001, code: "TRUE" },
    ];
    const table = errorRowsTable(rows.map((r) => bad(r)), config, config.fields);
    expect(await readBack(kind, table, config)).toEqual({
      mapping: { ID: "id", Born: "born", Sum: "sum", Code: "code", Errors: null },
      rows,
    });
  });

  it.each([[[1, 2]], [[1, 3]], [[2, 4, 9]]])("has every row again when the importer ignores the rows %j", async (skipRows) => {
    const config = sheet([field("name", "Name")]);
    const rows = [{ name: "Ann" }, { name: "Bob" }, { name: "Cid" }];
    const table = errorRowsTable(rows.map((r) => bad(r)), config, config.fields, { skipRows });
    expect((await readBack(kind, table, config, { skipRows })).rows).toEqual(rows);
  });

  it.each([
    ["label", field("notes", "Errors"), "Errors"],
    ["key", field("errors", "Remarks"), "Remarks"],
  ])("gives a field with that name as its %s its own column", async (_, own, header) => {
    const config = sheet([field("name", "Name"), own]);
    const table = errorRowsTable([bad({ name: "Ann", [own.key]: "late" })], config, config.fields);
    expect(table[0]).toEqual(["Name", header, "Errors 2"]);
    expect(await readBack(kind, table, config)).toEqual({
      mapping: { Name: "name", [header]: own.key, "Errors 2": null },
      rows: [{ name: "Ann", [own.key]: "late" }],
    });
  });

  it.each([
    ["Errors", "Errors 2"],
    ["Error", "Errors"],
  ])("does not fill the optional field %s, which the grid did not show", async (label, header) => {
    const config = sheet([field("name", "Name"), field("notes", label)]);
    const table = lines(config, [config.fields[0]]);
    expect(table[0]).toEqual(["Name", header]);
    expect(await readBack(kind, table, config)).toEqual({
      mapping: { Name: "name", [header]: null },
      rows: [{ name: "Ann", notes: null }],
    });
  });

  const PEOPLE = [field("name", "Name"), field("email", "Email"), field("phone", "Phone")];
  it.each<[string, FieldConfig[], [string, string][] | undefined, string[], string[]]>([
    ["a saved mapping for some of the fields", PEOPLE, [["Full Name", "name"]], ["name", "email", "phone"], ["Full Name", "Email", "Phone"]],
    ["a saved mapping that gives a label to another field", PEOPLE, [["Email", "name"]], ["name", "email"], ["Email", "email"]],
    // The first source is the header, but its field is not in the grid, so only the second one could take the column.
    ["a second source with the label of another field", PEOPLE, [["Full Name", "name"], ["Email", "name"]], ["email"], ["email"]],
    ["a saved mapping that keeps a column out", PEOPLE, [["Full Name", "name"], ["Phone", ""], ["Errors", ""]], ["name", "phone"], ["Full Name", "phone"]],
    ["a hidden field whose key is the label of another", [field("email", "Login"), field("mail2", "Email")], undefined, ["mail2"], ["Email"]],
  ])("gives every column its field again with %s", async (_, fields, saved, shown, headers) => {
    const config = sheet(fields, saved);
    const values = Object.fromEntries(shown.map((key) => [key, `value of ${key}`]));
    const table = errorRowsTable([bad(values)], config, fields.filter((f) => shown.includes(f.key)));
    expect(table[0]).toEqual([...headers, "Errors"]);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { rows } = await readBack(kind, table, config);
    warn.mockRestore();
    expect(rows).toEqual([{ ...Object.fromEntries(fields.map((f) => [f.key, null])), ...values }]);
  });

  it("still gives a column Errors of another file to a field that has this name", async () => {
    const config = sheet([field("name", "Name"), field("notes", "Errors")]);
    expect((await readBack(kind, [["Name", "Errors"], ["Ann", "late"]], config)).mapping).toEqual({ Name: "name", Errors: "notes" });
  });
});
