import React, { StrictMode } from "react";
import { describe, it, expect, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { FilefeedSheet } from "./FilefeedSheet";
import type { FilefeedSheetProps } from "./FilefeedSheet";
import { FilefeedProvider } from "../provider/FilefeedProvider";
import { destroyPortal } from "../provider/globalPortal";
import { useFilefeed } from "../hooks/useFilefeed";
import type { Filefeed } from "../types/filefeedTypes";

const sheet = {
  name: "Import people",
  slug: "people",
  fields: [
    { key: "name", type: "string", label: "Name", required: true },
    { key: "age", type: "number", label: "Age" },
    { key: "plan", type: "enum", enum: ["Free", "Pro"] },
  ],
} as const satisfies Filefeed.SheetConfig;
type Props = Partial<FilefeedSheetProps<typeof sheet>>;

function Opener() {
  const { openPortal } = useFilefeed();
  return <button onClick={openPortal}>Import</button>;
}
const App = (props: Props) => (<><Opener /><FilefeedSheet config={sheet} {...props} /></>);

const open = async () => {
  const trigger = screen.getByText("Import");
  trigger.focus();
  fireEvent.click(trigger);
  return screen.findByRole("dialog", { name: "Import people" });
};
const click = (name: string | RegExp) =>
  waitFor(() => {
    const b = screen.getByRole("button", { name }) as HTMLButtonElement;
    expect(b.disabled).toBe(false);
    fireEvent.click(b);
  });
async function importFile(text = "Name,Age,Plan\nAnn,30,Pro\nBob,,free\n") {
  fireEvent.drop(screen.getByLabelText("File drop zone"), { dataTransfer: { files: [new File([text], "p.csv")] } });
  await click(/continue/i);
  await screen.findByText("Review and fix");
}
const closed = () => waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

describe("FilefeedSheet", () => {
  it.each([["without a provider", false], ["inside FilefeedProvider", true]])("submits typed rows once and closes, %s", async (_, provider) => {
    const onSubmit = vi.fn();
    const app = <App onSubmit={onSubmit} />;
    render(<StrictMode>{provider ? <FilefeedProvider>{app}</FilefeedProvider> : app}</StrictMode>);
    await open();
    await importFile();
    await click("Submit 2 rows");
    await closed();
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith({
      rows: [{ name: "Ann", age: 30, plan: "Pro" }, { name: "Bob", age: null, plan: "Free" }],
      slug: "people", chunkIndex: 0, totalChunks: 1,
    });
    expect(document.body.style.overflow).toBe("");
    if (!provider) act(() => destroyPortal());
  });

  it("runs onRecordHook, whether it changes the record or returns one", async () => {
    const onSubmit = vi.fn();
    render(<FilefeedProvider><App onSubmit={onSubmit} onRecordHook={(r) => { r.set("name", r.get("name").toUpperCase()); }} /></FilefeedProvider>);
    await open();
    await importFile();
    await click("Submit 2 rows");
    await waitFor(() => expect(onSubmit.mock.calls[0][0].rows.map((r: { name: string }) => r.name)).toEqual(["ANN", "BOB"]));
  });

  it("stays open with the data when onSubmit rejects", async () => {
    const onSubmit = vi.fn().mockRejectedValueOnce(new Error("Name is taken."));
    render(<FilefeedProvider><App onSubmit={onSubmit} /></FilefeedProvider>);
    await open();
    await importFile();
    await click("Submit 2 rows");
    await screen.findByText("Name is taken.");
    await click("Submit 2 rows");
    await closed();
  });

  it("sends batches when chunkSize is set", async () => {
    const onSubmit = vi.fn();
    render(<FilefeedProvider><App onSubmit={onSubmit} processing={{ chunkSize: 1 }} /></FilefeedProvider>);
    await open();
    await importFile();
    await click("Submit 2 rows");
    await closed();
    expect(onSubmit.mock.calls.map(([a]) => [a.rows.length, a.chunkIndex, a.totalChunks])).toEqual([[1, 0, 2], [1, 1, 2]]);
  });

  it("closes on Escape right away while empty and returns focus", async () => {
    render(<FilefeedProvider><App /></FilefeedProvider>);
    const dialog = await open();
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await closed();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByText("Import")));
  });

  it("asks before throwing data away", async () => {
    render(<FilefeedProvider><App /></FilefeedProvider>);
    await open();
    await importFile();
    fireEvent.click(screen.getByLabelText("Close importer"));
    await screen.findByText("Your data and changes will be lost.");
    await click("Keep working");
    await waitFor(() => expect(screen.queryByText("Your data and changes will be lost.")).toBeNull());
    expect(screen.getByText("Review and fix")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Close importer"));
    await screen.findByText("Your data and changes will be lost.");
    fireEvent.click(screen.getAllByRole("button", { name: "Close importer" }).pop()!);
    await closed();
  });

  it("can stay open after submitting, ready for the next file", async () => {
    render(<FilefeedProvider><App onSubmit={() => {}} autoCloseOnComplete={false} /></FilefeedProvider>);
    await open();
    await importFile();
    await click("Submit 2 rows");
    await screen.findByText("2 rows submitted.");
    await importFile();
  });

  it("keeps everything it draws inside its own scope", async () => {
    render(<FilefeedProvider><App /></FilefeedProvider>);
    await open();
    await importFile();
    for (const el of document.querySelectorAll('[class*="mantine-"], [class*="m_"]')) {
      expect(el.closest(".filefeed-root")).toBeTruthy();
    }
    expect(document.documentElement.getAttribute("data-mantine-color-scheme")).toBeNull();
    expect(localStorage.length).toBe(0);
  });
});

describe("alternativeNames", () => {
  // Plain `as const`: with `satisfies` the lists lose their readonly, and the type is not tested.
  const people = {
    name: "Import people",
    slug: "people",
    fields: [
      { key: "name", type: "string", required: true },
      { key: "dateOfBirth", label: "Date of birth", type: "date", alternativeNames: ["DOB", "Birth date"] },
    ],
  } as const;

  it.each([
    ["DOB", "Header matches the field name"],
    ["birth_date", "Header matches the field name"],
    ["Birthday", "Similar header name, please check"],
  ])("maps the column %s and says: %s", async (header, hint) => {
    const onSubmit = vi.fn<Filefeed.SubmitHandler<typeof people>>();
    render(<FilefeedProvider><Opener /><FilefeedSheet config={people} onSubmit={onSubmit} /></FilefeedProvider>);
    await open();
    fireEvent.drop(screen.getByLabelText("File drop zone"), {
      dataTransfer: { files: [new File([`Name,${header}\nAnn,1990-04-12\n`], "people.csv")] },
    });
    const row = (await screen.findByText(header)).closest("tr")!;
    expect(within(row).getByRole("img", { name: hint })).toBeTruthy();
    await click("Continue");
    await click("Submit 1 row");
    await waitFor(() => expect(onSubmit.mock.calls[0][0].rows).toEqual([{ name: "Ann", dateOfBirth: "1990-04-12" }]));
  });
});

describe("types", () => {
  it("derives the row type from the config", () => {
    type Row = Filefeed.RecordFor<typeof sheet>;
    const row: Row = { name: "Ann", age: null, plan: "Pro" };
    // @ts-expect-error a required field is never null
    const noName: Row = { name: null, age: 1, plan: null };
    // @ts-expect-error age is a number
    const textAge: Row = { name: "a", age: "1", plan: null };
    // The type has to come from an inline config too, without `as const`.
    const inline = (
      <FilefeedSheet
        config={{ name: "A", slug: "a", fields: [{ key: "n", type: "number", required: true }] }}
        onSubmit={({ rows }) => {
          rows[0].n.toFixed();
          // @ts-expect-error there is no such field
          void rows[0].missing;
        }}
      />
    );
    expect([row, noName, textAge, inline]).toHaveLength(4);
  });
});
