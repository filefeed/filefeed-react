import React, { useEffect } from "react";
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import * as XLSX from "xlsx";
import FilefeedWorkbook from "./FilefeedWorkbook";
import { FilefeedSheet } from "./FilefeedSheet";
import { FilefeedProvider } from "../provider/FilefeedProvider";
import { useFilefeed } from "../hooks/useFilefeed";
import { parseExcel } from "../utils/fileParsing";
import type { FieldConfig, FieldMapping, FilefeedEvents, ProcessingOptions } from "../types";

const FIELDS: FieldConfig[] = [
  { key: "last", label: "Last, maiden", type: "string", required: true },
  { key: "city", label: "Città", type: "string" },
  { key: "code", label: 'The "code"', type: "string" },
];
const ROW = ["Rossi", "Roma", 7];
const RESULT = { last: "Rossi", city: "Roma", code: "7" };

const writer = vi.hoisted(() => ({ fails: false }));
vi.mock("../utils/writeExcel", async (load) => {
  const { textXlsx } = await load<typeof import("../utils/writeExcel")>();
  return {
    // Fails in the line that loads the writer, as a chunk that is gone does.
    get textXlsx() {
      if (writer.fails) throw new Error("The chunk did not load");
      return textXlsx;
    },
  };
});

const downloads: { blob: Blob; name: string; attached: boolean }[] = [];
const original = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
beforeEach(() => {
  downloads.length = 0;
  writer.fails = false;
  const blobs = new Map<string, Blob>();
  // jsdom has neither of the two.
  URL.createObjectURL = (blob: Blob) => {
    const url = `blob:test/${blobs.size}`;
    blobs.set(url, blob);
    return url;
  };
  URL.revokeObjectURL = () => {};
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push({ blob: blobs.get(this.href)!, name: this.download, attached: this.isConnected });
  });
});
afterEach(() => {
  URL.createObjectURL = original.create;
  URL.revokeObjectURL = original.revoke;
});

const workbook = (processing?: ProcessingOptions, saved?: FieldMapping[], events?: FilefeedEvents, fields = FIELDS, fileName?: string) => (
  <FilefeedWorkbook
    texts={fileName === undefined ? undefined : { templateFileName: fileName }}
    config={{
      name: "People",
      sheets: [{ name: "People", slug: "people", fields, ...(saved && { pipelineMappings: { fieldMappings: saved } }) }],
      processing,
    }}
    events={events}
  />
);

function Opened({ processing }: { processing?: ProcessingOptions }) {
  const { openPortal } = useFilefeed();
  useEffect(() => openPortal(), [openPortal]);
  return <FilefeedSheet config={{ name: "People", slug: "staff", fields: FIELDS }} processing={processing} />;
}
const sheet = (processing?: ProcessingOptions) => <FilefeedProvider><Opened processing={processing} /></FilefeedProvider>;

const link = () => screen.queryByRole("button", { name: "Download a template" });

async function download() {
  fireEvent.click(link()!);
  await waitFor(() => expect(downloads).toHaveLength(1));
  return downloads[0];
}

const bytesOf = (blob: Blob) =>
  new Promise<Uint8Array>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.readAsArrayBuffer(blob);
  });

/** The downloaded file with one more row, as a user would save it. */
async function filled(blob: Blob, row: unknown[] = ROW) {
  const book = XLSX.read(await bytesOf(blob), { type: "array" });
  XLSX.utils.sheet_add_aoa(book.Sheets[book.SheetNames[0]], [row], { origin: -1 });
  return new File([XLSX.write(book, { type: "array", bookType: "xlsx" })], "filled.xlsx");
}

describe.each([["FilefeedWorkbook", workbook], ["FilefeedSheet", sheet]])("the template link of %s", (_, importer) => {
  it("is there by default", async () => {
    render(importer());
    await screen.findByText("Drop your file here");
    expect(link()).toBeTruthy();
  });

  it.each([{ templateDownload: true }, { skipRows: [] }])("is there with %j", async (processing) => {
    render(importer(processing));
    await screen.findByText("Drop your file here");
    expect(link()).toBeTruthy();
  });

  it.each([{ templateDownload: false }, { skipRows: [1] }, { templateDownload: true, skipRows: [1] }])(
    "is gone with %j",
    async (processing) => {
      render(importer(processing));
      await screen.findByText("Drop your file here");
      expect(link()).toBeNull();
    }
  );
});

describe("the template file", () => {
  it("is an Excel file with one text cell for each label, in order", async () => {
    render(workbook());
    const { blob, name, attached } = await download();
    expect(name).toBe("people-template.xlsx");
    expect(blob.type).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    expect(attached).toBe(false);
    const book = XLSX.read(await bytesOf(blob), { type: "array" });
    expect(book.SheetNames).toEqual(["People"]);
    const { A1, B1, C1, ...rest } = book.Sheets.People;
    expect([A1, B1, C1].map((c) => [c.t, c.v])).toEqual(FIELDS.map((f) => ["s", f.label]));
    expect(rest["!ref"]).toBe("A1:C1");
  });

  it("has the format Text for every row of a column with text, and not for one with numbers", async () => {
    render(workbook(undefined, undefined, undefined, [...FIELDS, { key: "sum", label: "Sum", type: "number" }]));
    const book = XLSX.read(await bytesOf((await download()).blob), { type: "array", bookFiles: true });
    const { files } = book as unknown as { files: Record<string, { content: Uint8Array }> };
    const xml = new TextDecoder().decode(Uint8Array.from(files["xl/worksheets/sheet1.xml"].content));
    const columns = new DOMParser().parseFromString(xml, "text/xml").querySelectorAll("cols > col");
    expect([...columns].map((c) => c.getAttribute("style"))).toEqual(["1", "1", "1", null]);
  });

  it("is named after the slug of the sheet", async () => {
    render(sheet());
    await screen.findByText("Drop your file here");
    expect((await download()).name).toBe("staff-template.xlsx");
  });

  it.each(["{slug}-vorlage.csv", "{slug}-vorlage", "{slug}-vorlage.XLSX"])(
    "has the extension of its content when the host app names it %j",
    async (fileName) => {
      render(workbook(undefined, undefined, undefined, FIELDS, fileName));
      expect((await download()).name).toBe("people-vorlage.xlsx");
      writer.fails = true;
      downloads.length = 0;
      expect((await download()).name).toBe("people-vorlage.csv");
    }
  );

  it("is read back with the labels as headers", async () => {
    render(workbook());
    const { blob } = await download();
    expect((await parseExcel(await filled(blob))).headers).toEqual(FIELDS.map((f) => f.label));
  });

  it("is a CSV when the writer of Excel files does not load", async () => {
    writer.fails = true;
    render(workbook());
    const { blob, name } = await download();
    expect(name).toBe("people-template.csv");
    const bytes = await bytesOf(blob);
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(new TextDecoder().decode(bytes)).toBe('"Last, maiden","Città","The ""code"""');
  });
});

describe("a template that comes back with a row", () => {
  const saved = (...pairs: [string, string][]): FieldMapping[] => pairs.map(([source, target]) => ({ source, target }));

  /** Downloads the template, adds a row, drops it, and only ever presses the two buttons that go on. */
  async function roundTrip(mapping?: FieldMapping[], fields = FIELDS, row = ROW) {
    const onWorkbookComplete = vi.fn();
    const onDataImported = vi.fn();
    render(workbook(undefined, mapping, { onWorkbookComplete, onDataImported }, fields));
    const { blob } = await download();
    const files = [await filled(blob, row)];
    fireEvent.drop(screen.getByLabelText("File drop zone"), { dataTransfer: { files } });
    const next = (name: RegExp) =>
      waitFor(() => {
        const b = screen.getByRole("button", { name }) as HTMLButtonElement;
        expect(b.disabled).toBe(false);
        return b;
      });
    fireEvent.click(await next(/continue/i));
    fireEvent.click(await next(/^submit 1 row$/i));
    await waitFor(() => expect(onWorkbookComplete).toHaveBeenCalled());
    return { headers: onDataImported.mock.calls[0][0].headers, row: onWorkbookComplete.mock.calls[0][0][0].data };
  }

  it("is matched with no action of the user", async () => {
    expect((await roundTrip()).row).toEqual(RESULT);
  });

  it("is matched by a saved mapping whose sources are not the labels", async () => {
    const result = await roundTrip(saved(["Kennung", "code"], ["Nachname", "last"], ["Ort", "city"]));
    expect(result).toEqual({ headers: ["Nachname", "Ort", "Kennung"], row: RESULT });
  });

  it.each<[string, [string, string][], string[]]>([
    ["some of the fields", [["Nachname", "last"]], ["Nachname", "Città", 'The "code"']],
    ["a source with the label of another field", [["Città", "code"]], ["Last, maiden", "city", "Città"]],
    ["a second source with the label of another field", [["Nachname", "last"], ["Città", "last"]], ["Nachname", "city", 'The "code"']],
    ["a column with no field", [["Nachname", "last"], ["Città", ""]], ["Nachname", "city", 'The "code"']],
    ["a field that is gone", [["Nachname", "last"], ["Città", "gone"]], ["Nachname", "Città", 'The "code"']],
  ])("is matched by a saved mapping with %s", async (_, pairs, headers) => {
    expect(await roundTrip(saved(...pairs))).toEqual({ headers, row: RESULT });
  });

  it("is matched when the saved mapping leaves a field no name of its own, however strict the match is", async () => {
    const fields: FieldConfig[] = [
      { key: "id", label: "id", type: "string" },
      { key: "name", label: "Name", type: "string" },
    ];
    expect(await roundTrip(saved(["id", "name"]), fields, ["7", "Ann"])).toEqual({
      headers: ["id_2", "id"],
      row: { id: "7", name: "Ann" },
    });
  });

  it("is matched when two fields have the same label", async () => {
    const fields: FieldConfig[] = [
      { key: "work", label: "Email", type: "string" },
      { key: "home", label: "Email", type: "string" },
    ];
    expect(await roundTrip(undefined, fields, ["w@x.com", "h@x.com"])).toEqual({
      headers: ["Email", "home"],
      row: { work: "w@x.com", home: "h@x.com" },
    });
  });

  it("fills two fields from the one column of a shared source", async () => {
    const fields: FieldConfig[] = [
      { key: "login", label: "Login", type: "string" },
      { key: "email", label: "Email", type: "string" },
    ];
    expect(await roundTrip(saved(["Mail", "email"], ["Mail", "login"]), fields, ["a@x.com"])).toEqual({
      headers: ["Mail"],
      row: { login: "a@x.com", email: "a@x.com" },
    });
  });
});
