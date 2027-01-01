import React from "react";
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import FilefeedWorkbook from "./FilefeedWorkbook";
import { FilefeedSheet } from "./FilefeedSheet";
import { ReviewStep } from "./ReviewStep";
import { FilefeedProvider } from "../provider/FilefeedProvider";
import { Providers } from "../provider/Providers";
import { useFilefeed } from "../hooks/useFilefeed";
import { createWorkbookStore } from "../stores/workbookStore";
import type { FieldConfig, FilefeedEvents, ProcessingOptions } from "../types";

const FIELDS: FieldConfig[] = [
  { key: "name", label: "Name", type: "string", required: true },
  { key: "hired", label: "Hired", type: "date" },
  { key: "status", label: "Status", type: "enum", enum: ["Active", "Inactive"] },
  { key: "city", label: "City", type: "string" },
];
const FILE = "Name,Hired,Status\nAnn,N/A,Active\nBob,2026-01-02,Active\nn/a,n/a,Inactive\nCid,N/A,Active\n";

const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;
const opener = () => button("Find and replace");
const panel = () => screen.getByRole("group", { name: "Find and replace" });
const noPanel = () => expect(screen.queryByRole("group", { name: "Find and replace" })).toBeNull();
const field = (label: string) => within(panel()).getByLabelText(label) as HTMLInputElement | HTMLSelectElement;
const fill = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
const choose = (label: string, option: string) =>
  fill(label, [...(field(label) as HTMLSelectElement).options].find((o) => o.text === option)!.value);
const counted = () => panel().querySelector('[data-ff-part="find-replace-count"]')!.textContent;
const notice = () => panel().querySelector('[data-ff-part="notice-success"]')?.textContent;
const shown = (label: string) => screen.queryAllByLabelText(label, { selector: ".ff-cell" }).map((c) => (c as HTMLInputElement).value);

async function toReview(text = FILE) {
  fireEvent.drop(screen.getByLabelText("File drop zone"), { dataTransfer: { files: [new File([text], "people.csv")] } });
  const next = await waitFor(() => {
    const b = button(/continue/i);
    expect(b.disabled).toBe(false);
    return b;
  });
  fireEvent.click(next);
  await screen.findByText("Review and fix");
  await waitFor(() => expect(opener().disabled).toBe(false));
}
async function setup({ events, processing, text }: { events?: FilefeedEvents; processing?: ProcessingOptions; text?: string } = {}) {
  render(
    <FilefeedWorkbook
      config={{ name: "People", sheets: [{ name: "People", slug: "people", fields: FIELDS }], processing }}
      events={events}
    />
  );
  await toReview(text);
  fireEvent.click(opener());
}

describe("find and replace in the review step", () => {
  it("counts live, replaces in every column and says how many cells changed", async () => {
    await setup();
    expect(counted()).toBe("0 cells in 0 rows");
    expect(button("Replace in 0 cells").disabled).toBe(true);
    fill("Find", "N/A");
    expect(counted()).toBe("4 cells in 3 rows");
    fill("Replace with", "2026-05-06");
    fireEvent.click(button("Replace in 4 cells"));
    expect(notice()).toBe("4 cells changed.");
    expect(shown("Hired")).toEqual(["2026-05-06", "2026-01-02", "2026-05-06", "2026-05-06"]);
    expect(shown("Name")).toEqual(["Ann", "Bob", "2026-05-06", "Cid"]);
    expect(button("Replace in 0 cells").disabled).toBe(true);
    expect(document.activeElement).toBe(panel());
    fill("Find", "Bob");
    expect(notice()).toBeUndefined();
    expect(counted()).toBe("1 cell in 1 row");
    expect(button("Replace in 1 cell").disabled).toBe(false);
  });

  it("searches only the chosen column, and offers the columns of the grid", async () => {
    await setup();
    expect([...(field("In") as HTMLSelectElement).options].map((o) => o.text)).toEqual(["All columns", "Name", "Hired", "Status"]);
    expect([...(field("Match") as HTMLSelectElement).options].map((o) => o.text)).toEqual(["Whole cell", "Part of the cell"]);
    fill("Find", "n/a");
    choose("In", "Hired");
    fireEvent.click(button("Replace in 3 cells"));
    expect(shown("Hired")).toEqual(["", "2026-01-02", "", ""]);
    expect(shown("Name")[2]).toBe("n/a");
  });

  it("counts the cells that change, not the ones that match", async () => {
    await setup();
    choose("In", "Status");
    choose("Match", "Part of the cell");
    fill("Find", "active");
    fill("Replace with", "active");
    // "Active" stays "Active" and "Inactive" stays "Inactive".
    expect(counted()).toBe("0 cells in 0 rows");
    fill("Replace with", "ACTIVE ");
    expect(counted()).toBe("0 cells in 0 rows");
    fill("Find", "inactive");
    fill("Replace with", "Active");
    expect(counted()).toBe("1 cell in 1 row");
    fireEvent.click(button("Replace in 1 cell"));
    expect(notice()).toBe("1 cell changed.");
  });

  it("covers the rows that the filter hides", async () => {
    await setup();
    fireEvent.click(button(/^Valid/));
    expect(shown("Name")).toEqual(["Bob"]);
    fill("Find", "N/A");
    choose("In", "Hired");
    fireEvent.click(button("Replace in 3 cells"));
    expect(shown("Name")).toEqual(["Ann", "Bob", "n/a", "Cid"]);
  });

  it("is off while the rows are processed or submitted", async () => {
    const store = createWorkbookStore();
    store.getState().setConfig({ name: "P", sheets: [{ name: "P", slug: "p", fields: FIELDS }] });
    store.getState().setMappingBatch({ Name: "name" });
    store.getState().setProcessedRows([{ id: "row-0", data: { name: "N/A" }, errors: [], isValid: true }]);
    const step = (isSubmitting: boolean) => (
      <Providers colorScheme="light">
        <ReviewStep
          store={store}
          sheetConfig={store.getState().config.sheets[0]}
          onSubmit={() => {}}
          onBack={() => {}}
          isSubmitting={isSubmitting}
          allowInvalidRows={false}
        />
      </Providers>
    );
    const view = render(step(false));
    fireEvent.click(opener());
    fill("Find", "N/A");
    const off = () => [opener().disabled, button("Replace in 1 cell").disabled];
    expect(off()).toEqual([false, false]);
    view.rerender(step(true));
    expect(off()).toEqual([true, true]);
    view.rerender(step(false));
    expect(off()).toEqual([false, false]);
    act(() => store.getState().setLoading(true));
    expect(off()).toEqual([true, true]);
    act(() => store.getState().setLoading(false));
    expect(off()).toEqual([false, false]);
  });

  it("gives the host the new values", async () => {
    const onWorkbookComplete = vi.fn();
    await setup({ events: { onWorkbookComplete } });
    fill("Find", "N/A");
    choose("In", "Hired");
    fireEvent.click(button(/^Replace in/));
    fireEvent.click(button("Submit 4 rows"));
    await waitFor(() => expect(onWorkbookComplete).toHaveBeenCalled());
    expect(onWorkbookComplete.mock.calls[0][0].map((r: { data: { hired: unknown } }) => r.data.hired)).toEqual([null, "2026-01-02", null, null]);
  });

  it("starts in Find, closes on Escape and gives the focus back", async () => {
    await setup();
    expect(document.activeElement).toBe(field("Find"));
    expect(opener().getAttribute("aria-expanded")).toBe("true");
    const onHostKey = vi.fn();
    document.addEventListener("keydown", onHostKey);
    fireEvent.keyDown(field("Find"), { key: "Escape" });
    document.removeEventListener("keydown", onHostKey);
    expect(onHostKey).not.toHaveBeenCalled();
    noPanel();
    expect(document.activeElement).toBe(opener());
    fireEvent.click(opener());
    fireEvent.click(button("Close"));
    noPanel();
  });

  it("does nothing on Enter, and does not send a form around the importer", async () => {
    await setup();
    fill("Find", "N/A");
    // False means that the default action was prevented.
    expect(fireEvent.keyDown(field("Find"), { key: "Enter" })).toBe(false);
    expect(fireEvent.keyDown(button("Replace in 4 cells"), { key: "Enter" })).toBe(true);
    expect(counted()).toBe("4 cells in 3 rows");
  });

  it("closes only the panel on Escape inside FilefeedSheet", async () => {
    const sheet = { name: "Import people", slug: "people", fields: [{ key: "name", type: "string", label: "Name" }] } as const;
    const Open = () => <button onClick={useFilefeed().openPortal}>Import</button>;
    render(<FilefeedProvider><Open /><FilefeedSheet config={sheet} /></FilefeedProvider>);
    fireEvent.click(screen.getByText("Import"));
    await screen.findByRole("dialog", { name: "Import people" });
    await toReview("Name\nAnn\n");
    fireEvent.click(opener());
    fireEvent.keyDown(field("Find"), { key: "Escape" });
    await waitFor(noPanel);
    expect(screen.queryByText("Your data and changes will be lost.")).toBeNull();
    fireEvent.keyDown(opener(), { key: "Escape" });
    await screen.findByText("Your data and changes will be lost.");
  });
});
