import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as XLSX from "xlsx";
import FilefeedWorkbook from "./FilefeedWorkbook";
import { ReviewStep } from "./ReviewStep";
import { Providers } from "../provider/Providers";
import { createWorkbookStore } from "../stores/workbookStore";
import { EXCEL } from "../constants";
import type { CreateWorkbookConfig, DataRow, FieldConfig, FilefeedEvents, ProcessingOptions } from "../types";

const FIELDS: FieldConfig[] = [
  { key: "name", label: "Name", type: "string", required: true },
  { key: "email", label: "Email", type: "email" },
  { key: "hired", label: "Hired", type: "date" },
  { key: "salary", label: "Salary", type: "number" },
];
const GOOD = "Bob,bob@x.com,2026-01-02,7";
// The last row would be taken for a row of hints if its error messages counted.
const FILE = `Name,Email,Hired,Salary\n"Smith, ""Al""",nope,2026-04-03,1020.5\n${GOOD}\n,b;c,soon,x\n,nope,,\n`;

const downloads: File[] = [];
const limits = { ...EXCEL };
/** With no room for a cell, every table is too large for an Excel file. */
const onlyCsv = () => Object.assign(EXCEL, { MAX_CELLS_TO_WRITE: 0 });
const original = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
beforeEach(() => {
  downloads.length = 0;
  let latest: Blob;
  // jsdom has neither of the two.
  URL.createObjectURL = (blob: Blob) => {
    latest = blob;
    return "blob:test";
  };
  URL.revokeObjectURL = () => {};
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push(new File([latest], this.download, { type: latest.type }));
  });
});
afterEach(() => {
  URL.createObjectURL = original.create;
  URL.revokeObjectURL = original.revoke;
  Object.assign(EXCEL, limits);
});

const button = (name: string | RegExp) => screen.queryByRole("button", { name }) as HTMLButtonElement | null;
const enabled = (name: string | RegExp) =>
  waitFor(() => {
    const b = button(name);
    expect(b?.disabled).toBe(false);
    return b!;
  });
const DOWNLOAD = "Download rows with errors";

interface Setup {
  fields?: FieldConfig[];
  processing?: ProcessingOptions;
  events?: FilefeedEvents;
  rest?: Partial<CreateWorkbookConfig>;
}
function open(file: File | string, { fields = FIELDS, processing, events, rest }: Setup = {}) {
  const view = render(
    <FilefeedWorkbook
      config={{ name: "People", sheets: [{ name: "People", slug: "people", fields }], processing, ...rest }}
      events={events}
    />
  );
  fireEvent.drop(screen.getByLabelText("File drop zone"), { dataTransfer: { files: [typeof file === "string" ? new File([file], "people.csv") : file] } });
  return view;
}
async function toReview(file: File | string, options?: Setup) {
  const view = open(file, options);
  fireEvent.click(await enabled(/continue/i));
  await screen.findByText("Review and fix");
  return view;
}
async function download(): Promise<File> {
  fireEvent.click(await enabled(DOWNLOAD));
  await waitFor(() => expect(downloads).toHaveLength(1));
  return downloads[0];
}
const bytesOf = (blob: Blob) =>
  new Promise<Uint8Array>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.readAsArrayBuffer(blob);
  });
const textOf = async (blob: Blob) => new TextDecoder().decode(await bytesOf(blob));

describe("the button", () => {
  it("is not there when no row has an error", async () => {
    await toReview(`Name,Email,Hired,Salary\n${GOOD}\n`);
    await enabled("Submit 1 row");
    expect(button(DOWNLOAD)).toBeNull();
  });

  it("is off while the rows are processed or submitted", () => {
    const store = createWorkbookStore();
    store.getState().setConfig({ name: "P", sheets: [{ name: "P", slug: "p", fields: FIELDS }] });
    store.getState().setMappingBatch({ Name: "name" });
    const error = { row: 0, field: "name", message: "Name is required", severity: "error" as const };
    store.getState().setProcessedRows([{ id: "row-0", data: { name: null }, errors: [error], isValid: false }]);
    const step = (isSubmitting: boolean) => (
      <Providers colorScheme="light">
        <ReviewStep
          store={store}
          sheetConfig={store.getState().config.sheets[0]}
          onSubmit={() => {}}
          onBack={() => {}}
          isSubmitting={isSubmitting}
          allowInvalidRows
        />
      </Providers>
    );
    const view = render(step(false));
    expect(button(DOWNLOAD)!.disabled).toBe(false);
    view.rerender(step(true));
    expect(button(DOWNLOAD)!.disabled).toBe(true);
    store.getState().setLoading(true);
    view.rerender(step(false));
    expect(button(DOWNLOAD)!.disabled).toBe(true);
  });

  it("downloads the rows as they are now, also those the filter hides, and changes nothing", async () => {
    await toReview(FILE);
    const cell = screen.getAllByLabelText("Salary", { selector: ".ff-cell" })[2];
    fireEvent.change(cell, { target: { value: "55" } });
    fireEvent.blur(cell);
    fireEvent.click(button(/^Valid/)!);
    const file = await download();
    expect([file.name, file.type]).toEqual(["people-errors.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"]);
    const book = XLSX.read(await bytesOf(file), { type: "array" });
    expect(book.SheetNames).toEqual(["People"]);
    // Each value in a cell of its own, and as the text it is: 1020.5 is no number here.
    expect(XLSX.utils.sheet_to_json(book.Sheets.People, { header: 1 })).toEqual([
      ["Name", "Email", "Hired", "Salary", "Errors"],
      ['Smith, "Al"', "nope", "2026-04-03", "1020.5", "Email must be a valid email address"],
      [, "b;c", "soon", "55", "Name is required; Email must be a valid email address; Hired must be a valid date"],
      [, "nope", , , "Name is required; Email must be a valid email address"],
    ]);
    expect(button("Submit 4 rows")).toBeTruthy();
  });

  it("has the format Text in the columns with text, also where the user has to fill in a value", async () => {
    await toReview(FILE);
    const sheet = XLSX.read(await bytesOf(await download()), { type: "array", cellNF: true, sheetStubs: true }).Sheets.People;
    const formats = ["A3", "B3", "A4", "B4"].map((cell) => sheet[cell].z);
    expect(formats).toEqual(["@", "@", "@", "@"]);
    expect(["C2", "C3", "D2", "D3", "E2"].map((cell) => sheet[cell].z)).toEqual(Array(5).fill("General"));
    expect([sheet.C4, sheet.D4]).toEqual([undefined, undefined]);
  });

  it("gives a CSV when there are too many cells for an Excel file", async () => {
    onlyCsv();
    await toReview(FILE);
    const file = await download();
    expect([file.name, file.type]).toEqual(["people-errors.csv", "text/csv;charset=utf-8"]);
    expect(await textOf(file)).toBe(
      [
        '"Name","Email","Hired","Salary","Errors"',
        '"Smith, ""Al""","nope","2026-04-03","1020.5","Email must be a valid email address"',
        ',"b;c","soon","x","Name is required; Email must be a valid email address; Hired must be a valid date; Salary must be a valid number"',
        ',"nope",,,"Name is required; Email must be a valid email address"',
      ].join("\r\n")
    );
  });
});

describe.each(["xlsx", "csv"])("the file (%s) that comes back with the errors column in it", (kind) => {
  beforeEach(() => {
    if (kind === "csv") onlyCsv();
  });
  const DATE = { "MM/dd/yyyy": "04/03/2026" } as Record<string, string>;
  it.each<[string, ProcessingOptions, string]>([
    ["no option", {}, FILE],
    ["autoDetectMetadataRow", { autoDetectMetadataRow: true }, FILE],
    ["skipRows", { skipRows: [1, 2] }, `Export\nof today\n${FILE}`],
    ["dateOutputFormat", { dateOutputFormat: "MM/dd/yyyy" }, FILE],
  ])("has every row and column again with %s", async (_, options, text) => {
    const processing = { ...options, allowInvalidRows: true };
    const first = await toReview(text, { processing });
    const file = await download();
    expect(file.name).toBe(`people-errors.${kind}`);
    first.unmount();

    const onDataImported = vi.fn();
    const onWorkbookComplete = vi.fn();
    await toReview(file, { processing, events: { onDataImported, onWorkbookComplete } });
    fireEvent.click(await enabled("Submit 3 rows"));
    await waitFor(() => expect(onWorkbookComplete).toHaveBeenCalled());
    expect(onDataImported.mock.calls[0][0].headers).toEqual(["Name", "Email", "Hired", "Salary", "Errors"]);
    expect(onWorkbookComplete.mock.calls[0][0].map((r: DataRow) => r.data)).toEqual([
      { name: 'Smith, "Al"', email: "nope", hired: DATE[options.dateOutputFormat ?? ""] ?? "2026-04-03", salary: 1020.5 },
      { name: null, email: "b;c", hired: "soon", salary: "x" },
      { name: null, email: "nope", hired: null, salary: null },
    ]);
  });
});

describe("the errors column and the AI for columns", () => {
  const fields: FieldConfig[] = [FIELDS[0], { key: "error", label: "Error", type: "string" }];
  const CSV = "Name,Errors\nAnn,Name is taken\n";
  const ai = { aiColumnSuggestEndpoint: "/ai" };
  const reply = { ok: true, json: async () => ({ mappings: [{ source: "Errors", target: "error", confidence: 0.99 }] }) } as Response;

  it("is not sent, and is not mapped by a reply that names it", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(reply);
    const onWorkbookComplete = vi.fn();
    await toReview(CSV, { fields, rest: ai, events: { onWorkbookComplete } });
    const body = String(fetchMock.mock.calls[0][1]!.body);
    expect(JSON.parse(body)).toMatchObject({ headers: ["Name"], localMappings: { Name: "name" }, samples: { Name: ["Ann"] } });
    expect(body).not.toContain("Errors");
    fireEvent.click(await enabled("Submit 1 row"));
    await waitFor(() => expect(onWorkbookComplete).toHaveBeenCalled());
    expect(onWorkbookComplete.mock.calls[0][0][0].data).toEqual({ name: "Ann", error: null });
  });

  it("stays where the user puts it while the request runs", async () => {
    let answer = (_: Response) => {};
    vi.spyOn(globalThis, "fetch").mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const onMappingChanged = vi.fn();
    const name = { source: "Name", target: "name", confidence: 0.99 };
    open(CSV, { fields, rest: ai, events: { onMappingChanged } });
    const user = userEvent.setup({ delay: null });
    await user.click(await screen.findByRole("textbox", { name: /Errors/ }));
    await user.click(await screen.findByRole("option", { name: /Error/ }));
    await waitFor(() => expect(onMappingChanged).toHaveBeenLastCalledWith({ Name: "name", Errors: "error" }));
    answer({ ok: true, json: async () => ({ mappings: [name] }) } as Response);
    await waitFor(() => expect(onMappingChanged).toHaveBeenCalledTimes(2));
    expect(onMappingChanged).toHaveBeenLastCalledWith({ Name: "name", Errors: "error" });
  });
});
