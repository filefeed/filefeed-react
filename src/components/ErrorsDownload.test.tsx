import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import FilefeedWorkbook from "./FilefeedWorkbook";
import { ReviewStep } from "./ReviewStep";
import { Providers } from "../provider/Providers";
import { createWorkbookStore } from "../stores/workbookStore";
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

const downloads: { blob: Blob; name: string }[] = [];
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
    downloads.push({ blob: latest, name: this.download });
  });
});
afterEach(() => {
  URL.createObjectURL = original.create;
  URL.revokeObjectURL = original.revoke;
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
function open(file: Blob | string, { fields = FIELDS, processing, events, rest }: Setup = {}) {
  const view = render(
    <FilefeedWorkbook
      config={{ name: "People", sheets: [{ name: "People", slug: "people", fields }], processing, ...rest }}
      events={events}
    />
  );
  fireEvent.drop(screen.getByLabelText("File drop zone"), { dataTransfer: { files: [new File([file], "people.csv")] } });
  return view;
}
async function toReview(file: Blob | string, options?: Setup) {
  const view = open(file, options);
  fireEvent.click(await enabled(/continue/i));
  await screen.findByText("Review and fix");
  return view;
}
async function download(): Promise<Blob> {
  fireEvent.click(await enabled(DOWNLOAD));
  expect(downloads).toHaveLength(1);
  return downloads[0].blob;
}
const textOf = (blob: Blob) =>
  new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.readAsText(blob);
  });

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
    expect(await textOf(await download())).toBe(
      [
        '"Name","Email","Hired","Salary","Errors"',
        '"Smith, ""Al""","nope","2026-04-03","1020.5","Email must be a valid email address"',
        ',"b;c","soon","55","Name is required; Email must be a valid email address; Hired must be a valid date"',
        ',"nope",,,"Name is required; Email must be a valid email address"',
      ].join("\r\n")
    );
    expect(downloads[0].name).toBe("people-errors.csv");
    expect(button("Submit 4 rows")).toBeTruthy();
  });
});

describe("the file that comes back with the errors column in it", () => {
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
