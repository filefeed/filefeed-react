import React, { createRef } from "react";
import { describe, it, expect, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as XLSX from "xlsx";
import FilefeedWorkbook from "./FilefeedWorkbook";
import { FilefeedSheet } from "./FilefeedSheet";
import { FilefeedProvider } from "../provider/FilefeedProvider";
import { useFilefeed } from "../hooks/useFilefeed";
import type { CreateWorkbookConfig, FieldConfig, FilefeedEvents, FilefeedWorkbookRef, ImportedData, ProcessingOptions } from "../types";

const FIELDS: FieldConfig[] = [
  { key: "name", label: "Name", type: "string", required: true },
  { key: "email", label: "Email", type: "email" },
];
const config = (processing: ProcessingOptions = {}, rest: Partial<CreateWorkbookConfig> = {}): CreateWorkbookConfig => ({
  name: "People",
  sheets: [{ name: "People", slug: "people", fields: FIELDS }],
  processing,
  ...rest,
});

type Sheets = Record<string, { rows: unknown[][]; hidden?: boolean; range?: string }>;
const COVER = { rows: [["Staff list 2027"]] };
const PEOPLE = { rows: [["Name", "Email"], ["Ann", "ann@x.com"], ["Bob", "bob@x.com"]] };
const PLACES = { rows: [["City", "Zip"], ["Oslo", "0150"], ["Bergen", "5003"], ["Bodø", "8001"]] };
/** What a sheet with borders and colors but no value looks like to the reader. */
const FORMATS_ONLY = { rows: [], range: "A1:C3" };

function xlsx(sheets: Sheets, name = "people.xlsx") {
  const wb = XLSX.utils.book_new();
  for (const [title, { rows, range }] of Object.entries(sheets)) {
    const ws = XLSX.utils.aoa_to_sheet(rows);
    if (range) ws["!ref"] = range;
    XLSX.utils.book_append_sheet(wb, ws, title);
  }
  wb.Workbook = { Sheets: Object.values(sheets).map((s) => ({ Hidden: s.hidden ? 1 : 0 })) };
  return new File([XLSX.write(wb, { type: "array", bookType: name.endsWith(".xls") ? "biff8" : "xlsx" })], name);
}
const csv = (text: string) => new File([text], "people.csv");
const TITLED = "Staff list 2027,\nExported 1 January,\nName,Email\nAnn,ann@x.com\nBob,bob@x.com\n";

const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;
const row = (n: number) => screen.getByRole("radio", { name: new RegExp(`^Row ${n}:`) }) as HTMLInputElement;
const sheetChoice = (name: string) => screen.getByRole("radio", { name }) as HTMLInputElement;
const picker = () => screen.findByRole("group", { name: /^Choose the/ });
const noPicker = () => expect(screen.queryByRole("group", { name: /^Choose the/ })).toBeNull();
const change = () => screen.findByRole("button", { name: /^Change the/ });
const dropFile = (file: File) =>
  fireEvent.drop(screen.getByLabelText("File drop zone"), { dataTransfer: { files: [file] } });

function setup(file: File, c = config(), events: FilefeedEvents = {}) {
  const imported: ImportedData[] = [];
  const onError = vi.fn();
  const steps: string[] = [];
  const ref = createRef<FilefeedWorkbookRef>();
  const view = render(
    <FilefeedWorkbook
      ref={ref}
      config={c}
      events={{ onDataImported: (d) => imported.push(d), onError, onStepChange: (s) => steps.push(s), ...events }}
    />
  );
  dropFile(file);
  return { imported, onError, steps, ref, ...view };
}
const confirm = async (times: number, imported: ImportedData[]) => {
  fireEvent.click(button(/^Use row/));
  await waitFor(() => expect(imported).toHaveLength(times));
  await change();
  noPicker();
  return imported[times - 1];
};

describe("choosing the header row", () => {
  it("starts with the first row, and takes the row the user clicks", async () => {
    const { imported, steps } = setup(csv(TITLED));
    fireEvent.click(await change());
    const panel = await picker();
    expect(imported[0]).toMatchObject({ headers: ["Staff list 2027", "Column 2"], headerRow: 1 });
    expect(imported[0].rows).toHaveLength(4);
    expect(imported[0]).not.toHaveProperty("sheetName");
    expect(row(1).checked).toBe(true);

    fireEvent.click(within(panel).getByText("Email"));
    expect(row(3).checked).toBe(true);
    const data = await confirm(2, imported);
    expect(data).toEqual({
      headers: ["Name", "Email"],
      rows: [{ Name: "Ann", Email: "ann@x.com" }, { Name: "Bob", Email: "bob@x.com" }],
      fileName: "people.csv",
      fileType: "csv",
      headerRow: 3,
    });
    expect(screen.getByText("Headers in row 3.")).toBeTruthy();
    expect(screen.getByText("Mapped 2 of 2 fields")).toBeTruthy();
    expect(steps).toEqual(["import", "mapping"]);
  });

  it("submits the rows below the chosen row", async () => {
    const onWorkbookComplete = vi.fn();
    const { imported } = setup(csv(TITLED), config(), { onWorkbookComplete });
    fireEvent.click(await change());
    fireEvent.click(row(3));
    await confirm(2, imported);
    await waitFor(() => expect(button("Continue").disabled).toBe(false));
    fireEvent.click(button("Continue"));
    fireEvent.click(await screen.findByRole("button", { name: "Submit 2 rows" }));
    await waitFor(() => expect(onWorkbookComplete).toHaveBeenCalledTimes(1));
    expect(onWorkbookComplete.mock.calls[0][0].map((r: { data: unknown }) => r.data)).toEqual([
      { name: "Ann", email: "ann@x.com" }, { name: "Bob", email: "bob@x.com" },
    ]);
  });

  it("does not confirm a row with nothing below it", async () => {
    setup(csv(TITLED));
    fireEvent.click(await change());
    fireEvent.click(row(5));
    expect(button(/^Use row/).disabled).toBe(true);
    expect(screen.getByText("There are no rows of data below row 5.")).toBeTruthy();
    fireEvent.click(row(4));
    expect(button(/^Use row/).disabled).toBe(false);
  });

  it("leaves out skipRows, and keeps the row numbers of the file", async () => {
    const { imported } = setup(csv(TITLED), config({ skipRows: [2] }));
    fireEvent.click(await change());
    await picker();
    expect(screen.queryByRole("radio", { name: /^Row 2:/ })).toBeNull();
    fireEvent.click(row(3));
    expect(await confirm(2, imported)).toMatchObject({ headers: ["Name", "Email"], headerRow: 3 });
    expect(imported[1].rows).toHaveLength(2);
  });

  it("leaves out a skipped row below the header too", async () => {
    const { imported } = setup(csv(TITLED), config({ skipRows: [4] }));
    fireEvent.click(await change());
    fireEvent.click(row(3));
    expect((await confirm(2, imported)).rows).toEqual([{ Name: "Bob", Email: "bob@x.com" }]);
  });

  it("applies autoDetectMetadataRow below the chosen row", async () => {
    const onMetadataRowDetected = vi.fn();
    const text = `${TITLED}Accepted values: any full name,required\n`;
    const { imported } = setup(csv(text), config({ autoDetectMetadataRow: true }), { onMetadataRowDetected });
    fireEvent.click(await change());
    fireEvent.click(row(3));
    expect((await confirm(2, imported)).rows).toHaveLength(2);
    expect(onMetadataRowDetected).toHaveBeenLastCalledWith(expect.objectContaining({ rowIndex: 2 }));
  });

  it("shows the first 20 rows with content, with their numbers in the file", async () => {
    setup(csv(`Name,Email\n\n${"Ann,a@x.com\n".repeat(40)}`));
    fireEvent.click(await change());
    await picker();
    const radios = screen.getAllByRole("radio", { name: /^Row/ });
    expect(radios).toHaveLength(20);
    expect(radios.map((r) => r.getAttribute("aria-label")!.split(":")[0]).slice(0, 3)).toEqual(["Row 1", "Row 3", "Row 4"]);
    expect(screen.getByText("The first 20 of 41 rows with content.")).toBeTruthy();
  });

  it("keeps the mapping when nothing is changed", async () => {
    const { imported } = setup(csv("Name,Other\nAnn,ann@x.com\n"));
    await change();
    const u = userEvent.setup({ delay: null });
    await u.click(screen.getByRole("textbox", { name: "Maps Other to" }));
    await u.click(await screen.findByRole("option", { name: /Email/ }));
    expect(screen.getByText("Mapped 2 of 2 fields")).toBeTruthy();
    for (const name of ["Cancel", "Use row 1 as headers"]) {
      fireEvent.click(await change());
      await picker();
      fireEvent.click(button(name));
      noPicker();
      expect(screen.getByText("Mapped 2 of 2 fields")).toBeTruthy();
    }
    expect(imported).toHaveLength(1);
  });
});

describe("choosing the sheet", () => {
  it("starts on the first sheet and reads the other one on request", async () => {
    const { imported, onError } = setup(xlsx({ People: PEOPLE, Empty: { rows: [] }, Places: PLACES }));
    fireEvent.click(await change());
    await picker();
    expect(imported[0]).toEqual({
      headers: ["Name", "Email"],
      rows: [{ Name: "Ann", Email: "ann@x.com" }, { Name: "Bob", Email: "bob@x.com" }],
      fileName: "people.xlsx",
      fileType: "excel",
      sheetName: "People",
      headerRow: 1,
    });
    expect(screen.getByText('Sheet "People", 1 of 2. Headers in row 1.')).toBeTruthy();
    expect(screen.queryByRole("radio", { name: "Empty" })).toBeNull();
    expect(sheetChoice("People").checked).toBe(true);

    fireEvent.click(sheetChoice("Places"));
    expect(within(screen.getByRole("table")).getByText("Bodø")).toBeTruthy();
    const data = await confirm(2, imported);
    expect(data).toMatchObject({ headers: ["City", "Zip"], sheetName: "Places", headerRow: 1 });
    expect(data.rows).toHaveLength(3);
    expect(screen.getByText('Sheet "Places", 2 of 2. Headers in row 1.')).toBeTruthy();
    expect(onError).not.toHaveBeenCalled();
  });

  it("works for .xls files", async () => {
    const { imported } = setup(xlsx({ People: PEOPLE, Places: PLACES }, "people.xls"));
    fireEvent.click(await change());
    fireEvent.click(sheetChoice("Places"));
    expect((await confirm(2, imported)).headers).toEqual(["City", "Zip"]);
  });

  it("starts at the first row of each sheet, and comes back to the row in use", async () => {
    setup(xlsx({ People: PEOPLE, Places: { rows: [[], ["Cities"], ...PLACES.rows] } }));
    fireEvent.click(await change());
    fireEvent.click(row(2));
    fireEvent.click(sheetChoice("Places"));
    expect(row(2).checked).toBe(true);
    fireEvent.click(row(3));
    fireEvent.click(sheetChoice("People"));
    expect(row(1).checked).toBe(true);
  });

  it("reads a sheet that starts in another column", async () => {
    const shifted = [["Title"], ["Name", "Email"], ["Ann", "ann@x.com"]].map((r) => [null, null, ...r]);
    const { imported } = setup(xlsx({ People: PEOPLE, Shifted: { rows: shifted, range: "C1:D3" } }));
    fireEvent.click(await change());
    fireEvent.click(sheetChoice("Shifted"));
    fireEvent.click(row(2));
    expect(await confirm(2, imported)).toMatchObject({
      headers: ["Name", "Email"], rows: [{ Name: "Ann", Email: "ann@x.com" }], headerRow: 2,
    });
  });

  it("matches the columns of the new sheet again, with a saved mapping when it fits", async () => {
    const c = config();
    c.sheets[0] = { ...c.sheets[0], pipelineMappings: { fieldMappings: [{ source: "City", target: "name" }] } };
    const { imported } = setup(xlsx({ People: PEOPLE, Places: PLACES }), c);
    await change();
    await screen.findByText("Mapped 2 of 2 fields");
    fireEvent.click(await change());
    fireEvent.click(sheetChoice("Places"));
    await confirm(2, imported);
    expect(screen.getByText("Mapped 1 of 2 fields")).toBeTruthy();
    expect(screen.getByDisplayValue("Name")).toBeTruthy();
  });

  it("forgets what the user did on the old sheet, also when the headers are the same", async () => {
    const { imported } = setup(xlsx({ A: PEOPLE, B: { rows: [["Name", "Email"], ["Cid", "cid@x.com"]] } }));
    await change();
    const u = userEvent.setup({ delay: null });
    for (const mapped of ["Mapped 1 of 2 fields", "Mapped 2 of 2 fields"]) {
      await u.click(screen.getByRole("textbox", { name: "Maps Email to" }));
      await u.click(await screen.findByRole("option", { name: /Email/ }));
      await screen.findByText(mapped);
    }
    const matched = () => screen.getAllByRole("img", { name: "Header matches the field name" }).length;
    expect(matched()).toBe(1);
    fireEvent.click(await change());
    fireEvent.click(sheetChoice("B"));
    expect((await confirm(2, imported)).rows).toEqual([{ Name: "Cid", Email: "cid@x.com" }]);
    await waitFor(() => expect(matched()).toBe(2));
  });

  it("asks the AI endpoint about the new sheet, and drops the request for the old one", async () => {
    const asked: { headers: string[]; signal: AbortSignal }[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation((_url, init) => {
      asked.push({ headers: JSON.parse(String(init!.body)).headers, signal: init!.signal! });
      if (asked.length === 1) return new Promise(() => {});
      return Promise.resolve({
        ok: true, json: async () => ({ mappings: [{ source: "City", target: "name", confidence: 0.9 }] }),
      } as Response);
    });
    const { imported } = setup(xlsx({ People: PEOPLE, Places: PLACES }), config({}, { aiColumnSuggestEndpoint: "/ai" }));
    await waitFor(() => expect(asked).toHaveLength(1));
    fireEvent.click(await change());
    fireEvent.click(sheetChoice("Places"));
    await confirm(2, imported);
    await screen.findByDisplayValue("Name");
    expect(asked.map((a) => a.headers)).toEqual([["Name", "Email"], ["City", "Zip"]]);
    expect(asked[0].signal.aborted).toBe(true);
    expect(button("Continue").disabled).toBe(false);
  });

  it("does not wait for the AI when the new sheet has a saved mapping", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(() => {}));
    const c = config({}, { aiColumnSuggestEndpoint: "/ai" });
    c.sheets[0] = { ...c.sheets[0], pipelineMappings: { fieldMappings: [{ source: "City", target: "name" }] } };
    const { imported } = setup(xlsx({ People: PEOPLE, Places: PLACES }), c);
    await screen.findByRole("button", { name: "Matching columns…" });
    fireEvent.click(await change());
    fireEvent.click(sheetChoice("Places"));
    await confirm(2, imported);
    await waitFor(() => expect(button("Continue").disabled).toBe(false));
  });

  it("keeps the picker closed for a file with one sheet", async () => {
    const { imported } = setup(xlsx({ People: PEOPLE }));
    await change();
    noPicker();
    expect(screen.getByText('Sheet "People". Headers in row 1.')).toBeTruthy();
    fireEvent.click(await change());
    await picker();
    expect(screen.queryByRole("radiogroup", { name: "Sheet" })).toBeNull();
    expect(imported).toEqual([{
      headers: ["Name", "Email"],
      rows: [{ Name: "Ann", Email: "ann@x.com" }, { Name: "Bob", Email: "bob@x.com" }],
      fileName: "people.xlsx",
      fileType: "excel",
      // New. Everything above is what 1.0.0 gives.
      sheetName: "People",
      headerRow: 1,
    }]);
  });
});

describe("a default sheet that cannot be imported", () => {
  const NO_ROWS = "The file has column headers but no rows of data.";

  it("opens the picker in place of the error, for a cover page", async () => {
    const { imported, onError, steps } = setup(xlsx({ Cover: COVER, People: PEOPLE }));
    await picker();
    expect(screen.getByRole("alert").textContent).toBe(NO_ROWS);
    expect(onError).not.toHaveBeenCalled();
    expect(imported).toHaveLength(0);
    expect(sheetChoice("Cover").checked).toBe(true);
    expect(button(/^Use row/).disabled).toBe(true);

    fireEvent.click(sheetChoice("People"));
    const data = await confirm(1, imported);
    expect(data).toMatchObject({ headers: ["Name", "Email"], sheetName: "People", headerRow: 1 });
    expect(data.rows).toHaveLength(2);
    expect(onError).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(steps).toEqual(["import", "mapping"]);
  });

  it("opens the picker when the first sheet has too many rows, and refuses that sheet", async () => {
    const { imported } = setup(xlsx({ Places: PLACES, People: PEOPLE }), config({ maxRows: 2 }));
    await picker();
    expect(screen.getByRole("alert").textContent).toBe("The file has 3 rows. The limit is 2.");
    expect(button(/^Use row/).disabled).toBe(true);
    expect(screen.getByText("There are 3 rows below row 1. The limit is 2.")).toBeTruthy();
    fireEvent.click(sheetChoice("People"));
    expect((await confirm(1, imported)).sheetName).toBe("People");
  });

  it("opens the picker when the first sheet has only formats", async () => {
    const { imported } = setup(xlsx({ Blank: FORMATS_ONLY, People: PEOPLE }));
    await picker();
    expect(screen.getByRole("alert").textContent).toBe("The file is empty.");
    expect(screen.queryByText(/Blank/)).toBeNull();
    expect(screen.getByText('Sheet "People"')).toBeTruthy();
    expect((await confirm(1, imported)).rows).toHaveLength(2);
  });

  it("offers the hidden sheets when no visible one has a value", async () => {
    const { imported } = setup(xlsx({ Blank: FORMATS_ONLY, Secret: { ...PEOPLE, hidden: true } }));
    await picker();
    expect((await confirm(1, imported)).sheetName).toBe("Secret");
  });

  it("gives the error of today when the user closes the picker", async () => {
    const { imported, onError, steps, ref } = setup(xlsx({ Cover: COVER, People: PEOPLE }));
    await picker();
    fireEvent.click(button("Cancel"));
    noPicker();
    expect(screen.getByRole("alert").textContent).toBe(NO_ROWS);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith({ type: "import", message: NO_ROWS, originalError: expect.any(Error) });
    expect(imported).toHaveLength(0);
    expect(steps).toEqual(["import"]);
    expect(ref.current!.hasData()).toBe(false);
    dropFile(xlsx({ People: PEOPLE }));
    await change();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each<[string, () => File, ProcessingOptions, string]>([
    ["no other sheet", () => xlsx({ People: COVER }), {}, NO_ROWS],
    ["content only in a hidden sheet", () => xlsx({ People: COVER, Secret: { ...PEOPLE, hidden: true } }), {}, NO_ROWS],
    ["no value anywhere", () => xlsx({ A: FORMATS_ONLY, B: FORMATS_ONLY }), {}, "The file is empty."],
    ["a CSV over the limit", () => csv(TITLED), { maxRows: 1 }, "The file has 4 rows. The limit is 1."],
    ["a CSV with only headers", () => csv("Name,Email\n"), {}, NO_ROWS],
    ["a damaged file", () => new File([new Uint8Array([0x50, 0x4b, 3, 4, 1, 2, 3, 4])], "x.xlsx"), {}, "The Excel file could not be read. It may be damaged or not a real Excel file."],
  ])("gives the error right away with %s", async (_, file, processing, message) => {
    const { onError } = setup(file(), config(processing));
    expect((await screen.findByRole("alert")).textContent).toBe(message);
    expect(onError).toHaveBeenCalledTimes(1);
    noPicker();
  });

  it("reads a hidden sheet when no other one has content", async () => {
    const { imported } = setup(xlsx({ Empty: { rows: [] }, Secret: { ...PEOPLE, hidden: true } }));
    await change();
    noPicker();
    expect(imported[0]).toMatchObject({ headers: ["Name", "Email"], sheetName: "Secret" });
  });
});

describe("leaving the picker", () => {
  it("forgets a read that the host reset", async () => {
    const { imported, ref } = setup(xlsx({ People: PEOPLE, Places: PLACES }));
    fireEvent.click(await change());
    fireEvent.click(sheetChoice("Places"));
    fireEvent.click(button(/^Use row/));
    act(() => ref.current!.reset());
    noPicker();
    expect(screen.getByText("Drop your file here")).toBeTruthy();
    await new Promise((r) => setTimeout(r, 100));
    expect(imported).toHaveLength(1);
    expect(screen.getByText("Drop your file here")).toBeTruthy();
    expect(button("Enter manually").disabled).toBe(false);
  });

  it("forgets it too when the host kept the ref from before", async () => {
    const { imported, ref } = setup(xlsx({ People: PEOPLE, Places: PLACES }));
    await change();
    const kept = ref.current!;
    fireEvent.click(await change());
    fireEvent.click(sheetChoice("Places"));
    fireEvent.click(button(/^Use row/));
    act(() => kept.reset());
    await new Promise((r) => setTimeout(r, 100));
    expect(imported).toHaveLength(1);
    expect(screen.getByText("Drop your file here")).toBeTruthy();
  });

  it.each<[string, (view: ReturnType<typeof setup>) => void]>([
    ["resets the importer", ({ ref }) => ref.current!.reset()],
    ["removes the importer", ({ unmount }) => unmount()],
  ])("still reports the error once when the host %s", async (_, leave) => {
    const view = setup(xlsx({ Cover: COVER, People: PEOPLE }));
    await picker();
    expect(view.onError).not.toHaveBeenCalled();
    await act(async () => leave(view));
    expect(view.onError).toHaveBeenCalledTimes(1);
    expect(view.onError.mock.calls[0][0].message).toBe("The file has column headers but no rows of data.");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("leaves the page alone when onError of the host throws while the importer is removed", async () => {
    const thrown = vi.fn();
    process.prependListener("uncaughtException", thrown);
    const others = process.listeners("uncaughtException").slice(1);
    others.forEach((l) => process.removeListener("uncaughtException", l));
    const Host = ({ on }: { on: boolean }) => (
      <><p>Host page</p>{on ? <FilefeedWorkbook config={config()} events={{ onError: () => { throw new Error("host"); } }} /> : null}</>
    );
    try {
      const { rerender } = render(<Host on />);
      dropFile(xlsx({ Cover: COVER, People: PEOPLE }));
      await picker();
      rerender(<Host on={false} />);
      await new Promise((r) => setTimeout(r, 20));
    } finally {
      others.forEach((l) => process.on("uncaughtException", l));
      process.removeListener("uncaughtException", thrown);
    }
    expect(thrown).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Host page")).toBeTruthy();
  });

  it("reports nothing after a choice, also when the host resets from onDataImported", async () => {
    const ref = createRef<FilefeedWorkbookRef>();
    const onError = vi.fn();
    const onDataImported = vi.fn(() => ref.current!.reset());
    render(<FilefeedWorkbook ref={ref} config={config()} events={{ onError, onDataImported }} />);
    dropFile(xlsx({ Cover: COVER, People: PEOPLE }));
    await picker();
    fireEvent.click(sheetChoice("People"));
    fireEvent.click(button(/^Use row/));
    await waitFor(() => expect(onDataImported).toHaveBeenCalledTimes(1));
    await waitFor(noPicker);
    expect(onError).not.toHaveBeenCalled();
  });

  it("gives way to a file chosen from a dialog that was open already", async () => {
    const inputs: HTMLInputElement[] = [];
    vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(function (this: HTMLInputElement) { inputs.push(this); });
    const first = xlsx({ Cover: COVER, A: FORMATS_ONLY, B: PLACES, People: PEOPLE });
    const view = render(<FilefeedWorkbook config={config()} events={{ onError: () => {} }} />);
    fireEvent.click(button("Choose file"));
    dropFile(first);
    await picker();
    fireEvent.click(sheetChoice("People"));
    Object.defineProperty(inputs[0], "files", { value: [xlsx({ Cover: COVER, Only: PEOPLE })] });
    act(() => { inputs[0].dispatchEvent(new Event("change")); });
    await waitFor(() => expect(screen.getByRole("radio", { name: "Only" })).toBeTruthy());
    expect(sheetChoice("Cover").checked).toBe(true);
    view.unmount();
  });

  it("stops the read when the user cancels while it runs", async () => {
    const { imported, onError } = setup(xlsx({ Cover: COVER, People: PEOPLE }));
    await picker();
    fireEvent.click(sheetChoice("People"));
    fireEvent.click(button(/^Use row/));
    fireEvent.click(button("Cancel"));
    await new Promise((r) => setTimeout(r, 100));
    expect(imported).toHaveLength(0);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(button("Enter manually").disabled).toBe(false);
  });

  it("says so when the file cannot be read a second time, and keeps what was imported", async () => {
    const { imported, onError } = setup(xlsx({ People: PEOPLE, Places: PLACES }));
    fireEvent.click(await change());
    fireEvent.click(sheetChoice("Places"));
    // What a browser does when the file was changed or moved meanwhile.
    vi.spyOn(FileReader.prototype, "readAsArrayBuffer").mockImplementation(function (this: FileReader) {
      setTimeout(() => this.onerror?.(new ProgressEvent("error") as ProgressEvent<FileReader>), 0);
    });
    fireEvent.click(button(/^Use row/));
    expect((await screen.findByRole("alert")).textContent).toBe("The file could not be read.");
    expect(onError).toHaveBeenCalledTimes(1);
    noPicker();
    expect(imported).toHaveLength(1);
    expect(screen.getByText('Sheet "People", 1 of 2. Headers in row 1.')).toBeTruthy();
  });
});

describe("keyboard and screen readers", () => {
  it("can be used with the keyboard alone", async () => {
    const { imported } = setup(xlsx({ People: PEOPLE, Places: { rows: [["Cities"], ...PLACES.rows] } }));
    const u = userEvent.setup({ delay: null });
    (await change()).focus();
    await u.keyboard("{Enter}");
    await picker();
    expect(document.activeElement).toBe(row(1));
    await u.tab({ shift: true });
    expect(document.activeElement).toBe(sheetChoice("People"));
    await u.keyboard("{ArrowRight}");
    expect(sheetChoice("Places").checked).toBe(true);
    await u.tab();
    expect(document.activeElement).toBe(row(1));
    await u.keyboard("{ArrowDown}");
    expect(row(2).checked).toBe(true);
    await u.tab();
    expect(document.activeElement).toBe(button("Cancel"));
    await u.tab();
    await u.keyboard("{Enter}");
    await waitFor(() => expect(imported).toHaveLength(2));
    expect(imported[1]).toMatchObject({ headers: ["City", "Zip"], headerRow: 2 });
    await waitFor(async () => expect(document.activeElement).toBe(await change()));
  });

  it("has a name for each part", async () => {
    setup(xlsx({ People: PEOPLE, Places: PLACES }));
    fireEvent.click(await change());
    await picker();
    expect(screen.getByRole("radiogroup", { name: "Sheet" })).toBeTruthy();
    expect(screen.getByRole("radiogroup", { name: "Header row" })).toBeTruthy();
    expect(screen.getByRole("table", { name: "First rows of the sheet" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Row 2: Ann, ann@x.com" })).toBeTruthy();
  });

  it("closes on Escape and gives the focus back", async () => {
    setup(csv(TITLED));
    (await change()).click();
    await picker();
    const onHostKey = vi.fn();
    document.addEventListener("keydown", onHostKey);
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    document.removeEventListener("keydown", onHostKey);
    expect(onHostKey).not.toHaveBeenCalled();
    noPicker();
    expect(document.activeElement).toBe(await change());
  });

  it("does not take the focus from the page around it", async () => {
    const outside = document.createElement("input");
    document.body.appendChild(outside);
    outside.focus();
    setup(xlsx({ Cover: COVER, People: PEOPLE }));
    await picker();
    expect(document.activeElement).toBe(outside);
    fireEvent.click(button("Cancel"));
    expect(document.activeElement).toBe(outside);
  });

  it("closes only the picker on Escape inside FilefeedSheet", async () => {
    const onError = vi.fn();
    const sheet = { name: "Import people", slug: "people", fields: [{ key: "name", type: "string", label: "Name" }] } as const;
    const Open = () => <button onClick={useFilefeed().openPortal}>Import</button>;
    render(<FilefeedProvider><Open /><FilefeedSheet config={sheet} events={{ onError }} /></FilefeedProvider>);
    fireEvent.click(screen.getByText("Import"));
    const dialog = await screen.findByRole("dialog", { name: "Import people" });
    dropFile(xlsx({ Cover: COVER, People: PEOPLE }));
    await picker();
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(noPicker);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("dialog", { name: "Import people" })).toBeTruthy();
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
