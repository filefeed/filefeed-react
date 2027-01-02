import React from "react";
import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import FilefeedWorkbook from "./FilefeedWorkbook";
import type { ImportedData, SheetConfig } from "../types";

function drop(sheet: Partial<SheetConfig>, text: string) {
  const onDataImported = vi.fn<(data: ImportedData) => void>();
  render(
    <FilefeedWorkbook
      config={{ name: "People", sheets: [{ name: "People", slug: "people", fields: [], ...sheet }] }}
      events={{ onDataImported }}
    />
  );
  fireEvent.drop(screen.getByLabelText("File drop zone"), { dataTransfer: { files: [new File([text], "people.csv")] } });
  return onDataImported;
}

const TAGS = "Name,Tags (a; b; c)\nAnn,x; y; z\n";
const HEADERS = ["Name", "Tags (a; b; c)"];

describe("text with semicolons and no quotes in a comma file", () => {
  it.each<[string, Partial<SheetConfig>]>([
    ["a label", { fields: [{ key: "tags", label: "Tags (a; b; c)", type: "string" }] }],
    ["a key", { fields: [{ key: "name", label: "Full person", type: "string" }] }],
    ["an alternative name", { fields: [{ key: "n", label: "Person", type: "string", alternativeNames: ["Name"] }] }],
    ["the source of a saved mapping", {
      fields: [{ key: "n", label: "Person", type: "string" }],
      pipelineMappings: { fieldMappings: [{ source: "Name", target: "n" }] },
    }],
  ])("is read as two columns when the header has %s", async (_, sheet) => {
    const imported = drop(sheet, TAGS);
    await waitFor(() => expect(imported).toHaveBeenCalledTimes(1));
    expect(imported.mock.calls[0][0].headers).toEqual(HEADERS);
  });

  it("is read with the fields that the host has loaded since", async () => {
    const onDataImported = vi.fn<(data: ImportedData) => void>();
    const importer = (label: string) => (
      <FilefeedWorkbook
        config={{ name: "People", sheets: [{ name: "People", slug: "people", fields: [{ key: "f", label, type: "string" }] }] }}
        events={{ onDataImported }}
      />
    );
    const { rerender } = render(importer("Loading"));
    rerender(importer("Name"));
    fireEvent.drop(screen.getByLabelText("File drop zone"), { dataTransfer: { files: [new File([TAGS], "people.csv")] } });
    await waitFor(() => expect(onDataImported).toHaveBeenCalledTimes(1));
    expect(onDataImported.mock.calls[0][0].headers).toEqual(HEADERS);
  });

  it("is split the same way when the user chooses another header row", async () => {
    const imported = drop({ fields: [{ key: "name", label: "Name", type: "string" }] }, `${TAGS}Bob,u; v; w\n`);
    fireEvent.click(await screen.findByRole("button", { name: /^Change the/ }));
    fireEvent.click(await screen.findByRole("radio", { name: /^Row 2:/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Use row/ }));
    await waitFor(() => expect(imported).toHaveBeenCalledTimes(2));
    expect(imported.mock.calls[1][0].headers).toEqual(["Ann", "x; y; z"]);
  });
});

it.each([
  ["two columns", 'Name,Notes\r\nAnn,x\nBob,"y\r\nz"\n', [{ Name: "Ann", Notes: "x" }, { Name: "Bob", Notes: "y\r\nz" }]],
  ["one column", "Name\r\nAnn\nBob\n", [{ Name: "Ann" }, { Name: "Bob" }]],
])("a file with a Windows line end after the header only gives its rows, with %s", async (_, text, rows) => {
  const imported = drop({ fields: [{ key: "name", label: "Name", type: "string" }] }, text);
  await waitFor(() => expect(imported).toHaveBeenCalledTimes(1));
  expect(imported.mock.calls[0][0].rows).toEqual(rows);
});
