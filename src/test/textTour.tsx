import React from "react";
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { vi } from "vitest";
import * as XLSX from "xlsx";
import FilefeedWorkbook from "../components/FilefeedWorkbook";
import { FilefeedSheet } from "../components/FilefeedSheet";
import { ValueMappingStep } from "../components/ValueMappingStep";
import { FilefeedProvider } from "../provider/FilefeedProvider";
import { useFilefeed } from "../hooks/useFilefeed";
import type { CreateWorkbookConfig, FieldConfig, FilefeedEvents, FilefeedSDKProps, ProcessingOptions, ValidationRegistry, ValidationRule } from "../types";

/**
 * Opens the importer in every state it has, and calls `look` in each of them.
 * All data of the tour is in Greek letters, so a Latin letter on the screen is
 * a text of the importer. Elements are found with no text, because the texts
 * are what the tour is there to check.
 */
export interface Visit {
  /** Given to every component: the texts to show. */
  props: Pick<FilefeedSDKProps, "texts" | "locale">;
  look: () => void;
}
type Stop = (visit: Visit) => Promise<void>;

const FIELDS: FieldConfig[] = [
  { key: "name", label: "Όνομα", type: "string", required: true, description: "Πλήρες όνομα" },
  { key: "mail", label: "Διεύθυνση", type: "email", unique: true },
  { key: "plan", label: "Πακέτο", type: "enum", enum: ["Μικρό", "Μεγάλο"] },
  { key: "active", label: "Ενεργό", type: "boolean" },
];
const GOOD = "Όνομα,Διεύθυνσης,Πακέτο,Ενεργό\nΆννα,α@β.γ,Μικρό,1\nΝίκος,δ@β.γ,Μεγάλο,0\n";
const BAD = "Όνομα,Διεύθυνση,Πακέτο,Ενεργό\nΆννα,α@β.γ,Μικρός,1\n,α@β.γ,Μικρός,0\nΝίκος,δ,Ω,1\nΕύα,ε@β.γ,Μεγάλος,1\n";

const find = <T extends HTMLElement>(selector: string) =>
  waitFor(() => {
    const el = document.querySelector<T>(selector);
    if (!el) throw new Error(`Nothing found for ${selector}`);
    return el;
  });
const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];
const click = async (selector: string) => {
  const el = await waitFor(() => {
    const found = document.querySelector<HTMLButtonElement>(selector);
    if (!found || found.disabled) throw new Error(`Nothing to click for ${selector}`);
    return found;
  });
  fireEvent.click(el);
};
const type = (el: Element, value: string) => fireEvent.change(el, { target: { value } });

const MAPPING = '[data-ff-part="mapping-step"]';
const REVIEW = '[data-ff-part="review-step"]';
const NOTICE = '[data-ff-part^="notice-"]';
const DROP_ZONE = ".filefeed-workbook [role=region]";
const PICKER = '[data-ff-part="source-picker"]';

interface Options {
  processing?: ProcessingOptions;
  events?: FilefeedEvents;
  fields?: FieldConfig[];
  rest?: Partial<CreateWorkbookConfig>;
  name?: string;
}
function open({ props }: Visit, { processing, events, fields = FIELDS, rest, name = "Λίστα" }: Options = {}) {
  const config = { name, sheets: [{ name, slug: "list", fields }], processing, ...rest };
  return render(<FilefeedWorkbook {...props} config={config} events={events} />);
}
const drop = (...content: BlobPart[]) => dropFile(new File(content, "λίστα.csv"));
const dropFile = (file: File) => fireEvent.drop(all(DROP_ZONE)[0], { dataTransfer: { files: [file] } });
const sized = (file: File, size: number) => Object.defineProperty(file, "size", { value: size });

function excel(sheets: Record<string, unknown[][]>) {
  const book = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), name);
  return new File([XLSX.write(book, { type: "array", bookType: "xlsx" })], "λίστα.xlsx");
}
async function toReview(text: string) {
  drop(text);
  await click(`${MAPPING} .ff-btn-primary`);
  await find(`${REVIEW} [data-ff-row]`);
}
const never = () => new Promise<never>(() => {});

const firstStep: Record<string, Stop> = {
  "drop zone": async (visit) => {
    open(visit);
    visit.look();
  },
  "drop zone of a sheet with no name and one field": async (visit) => {
    open(visit, { name: "", fields: FIELDS.slice(1, 2) });
    visit.look();
  },
  "manual entry": async (visit) => {
    open(visit);
    fireEvent.click(all(`${DROP_ZONE} .ff-btn-secondary`)[0]);
    visit.look();
    const cells = all(".ff-cell");
    type(cells[1], "α@β.γ");
    type(cells[FIELDS.length], "Άννα");
    type(cells[FIELDS.length + 1], "α@β.γ");
    type(cells[FIELDS.length + 3], "true");
    visit.look();
    type(cells[1], "δ@β.γ");
    type(cells[0], "Νίκος");
    visit.look();
    fireEvent.paste(cells[2 * FIELDS.length], { clipboardData: { getData: () => "Ζωή\tζ@β.γ\tΩ" } });
    visit.look();
  },
};

const fileErrors: Record<string, Stop> = Object.fromEntries(
  Object.entries<[() => File, ProcessingOptions?]>({
    "a file of another kind": [() => new File(["α"], "λίστα")],
    "a file above the limit": [() => sized(new File(["α"], "λ.csv"), 3_500_000), { maxFileSize: 1_048_576 }],
    "an empty file": [() => new File([""], "λ.csv")],
    "a file with headers only": [() => new File(["Όνομα\n"], "λ.csv")],
    "a file with too many rows": [() => new File(["Όνομα\nα\nβ\n"], "λ.csv"), { maxRows: 1 }],
    "a file with a stray quote": [() => new File(['Όνομα,Πακέτο\n"α"β,γ\n'], "λ.csv")],
    "an Excel file that is too large": [() => sized(new File(["α"], "λ.xlsx"), 99_999_999)],
    "a damaged Excel file": [() => new File([new Uint8Array([0x50, 0x4b, 3, 4, 1])], "λ.xlsx")],
    "an Excel file with a password": [
      () => {
        const cfb = XLSX.CFB.utils.cfb_new();
        XLSX.CFB.utils.cfb_add(cfb, "/EncryptionInfo", new Uint8Array([4, 0, 4, 0, 0x40, 0, 0, 0]));
        XLSX.CFB.utils.cfb_add(cfb, "/EncryptedPackage", new Uint8Array(8));
        return new File([new Uint8Array(XLSX.CFB.write(cfb, { type: "array" }) as number[])], "λ.xlsx");
      },
    ],
  }).map(([name, [file, processing]]) => [
    name,
    async (visit: Visit) => {
      open(visit, { processing });
      dropFile(file());
      await find(NOTICE);
      visit.look();
    },
  ])
);
fileErrors["a file the browser cannot read"] = async (visit) => {
  vi.stubGlobal("FileReader", class {
    onerror = () => {};
    readAsArrayBuffer() {
      this.onerror();
    }
  });
  open(visit);
  drop("α");
  await find(NOTICE);
  visit.look();
  vi.unstubAllGlobals();
};

const pickers: Record<string, Stop> = {
  "picker of a CSV file with more rows and columns than it shows": async (visit) => {
    open(visit);
    drop(Array.from({ length: 30 }, (_, r) => Array.from({ length: 60 }, (_, c) => `α${r}β${c}`).join()).join("\n"));
    await click('[data-ff-part="source-change"]');
    await find(PICKER);
    visit.look();
  },
  "picker of an Excel file with one sheet": async (visit) => {
    open(visit);
    dropFile(excel({ Α: [["Όνομα"], ["Άννα"]] }));
    await find('[data-ff-part="source"]');
    visit.look();
    await click('[data-ff-part="source-change"]');
    await find(PICKER);
    visit.look();
    fireEvent.click(all(`${PICKER} tr`)[1]);
    visit.look();
  },
  "picker of an Excel file with two sheets, the first too long": async (visit) => {
    open(visit, { processing: { maxRows: 2 } });
    dropFile(excel({ Α: [["Όνομα"], ["α"], ["β"], ["γ"]], Β: [["Όνομα"], ["Άννα"]] }));
    await find(PICKER);
    visit.look();
    fireEvent.click(all(`${PICKER} .ff-picker-sheet input`)[1]);
    fireEvent.click(all(`${PICKER} .ff-btn-primary`)[0]);
    await find('[data-ff-part="source"]');
    visit.look();
  },
};

const mapping: Record<string, Stop> = {
  "mapping step with a required field that is not in the file": async (visit) => {
    open(visit);
    drop("Διεύθυνσης,,Άλλο\nα@β.γ,5,\n");
    await find('[data-ff-part="missing-required"]');
    visit.look();
    fireEvent.click(all(`${MAPPING} [aria-controls]`)[0]);
    visit.look();
  },
  "mapping step that lets the user go on without a required field": async (visit) => {
    open(visit, { processing: { allowUnmappedRequired: true } });
    drop("Διεύθυνση,Πακέτο,Ενεργό\nα@β.γ,Μικρό,1\n");
    await find('[data-ff-part="missing-required"]');
    visit.look();
    await click(`${MAPPING} .ff-btn-primary`);
    await find(`${REVIEW} [data-ff-row]`);
    visit.look();
  },
  "mapping step with its lists open": async (visit) => {
    open(visit);
    drop(GOOD);
    const inputs = await waitFor(() => {
      const found = all(`${MAPPING} tbody .ff-input`);
      if (found.length !== 4) throw new Error("The columns are not matched yet");
      return found;
    });
    visit.look();
    fireEvent.click(inputs[1]);
    await find('[data-filefeed-popups] [role="option"]');
    visit.look();
    type(inputs[1], "Ψ");
    visit.look();
    fireEvent.blur(inputs[1]);
    fireEvent.click(all(`${MAPPING} tbody button[aria-expanded]`)[0]);
    await find('[data-filefeed-popups] button[role="option"]');
    visit.look();
    fireEvent.click(all('[data-filefeed-popups] button[role="option"]')[1]);
    visit.look();
  },
  "mapping step on a phone": async (visit) => {
    const isNarrow = { matches: true, addEventListener: () => {}, removeEventListener: () => {} };
    vi.spyOn(window, "matchMedia").mockReturnValue(isNarrow as unknown as MediaQueryList);
    open(visit);
    drop("Όνομα,Άλλο\nΆννα,\n");
    await find('[data-ff-part="mapping-cards"]');
    visit.look();
    fireEvent.click(all(`[data-ff-part="mapping-cards"] button[aria-expanded]`)[0]);
    await find('[data-filefeed-popups] button[role="option"]');
    fireEvent.click(all('[data-filefeed-popups] button[role="option"]')[1]);
    visit.look();
  },
  "mapping step that waits for the AI, and with its answer": async (visit) => {
    let answer = (_: Response) => {};
    vi.spyOn(globalThis, "fetch").mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    open(visit, { rest: { aiColumnSuggestEndpoint: "/ai" } });
    drop("Όνομα,Σχέδιο\nΆννα,Μικρό\n");
    await find("[data-ff-ai-pending]");
    visit.look();
    const mappings = [{ source: "Σχέδιο", target: "plan", confidence: 0.9 }];
    await act(async () => answer(new Response(JSON.stringify({ mappings }))));
    visit.look();
  },
  "mapping step while the rows are processed": async (visit) => {
    open(visit);
    drop(GOOD);
    await click(`${MAPPING} .ff-btn-primary`);
    visit.look();
    await find(REVIEW);
  },
  "processing that fails": async (visit) => {
    const value = { toString: () => { throw "α"; } } as unknown as string;
    open(visit, { fields: [{ key: "age", label: "Ηλικία", type: "number", validations: [{ type: "min", value }] }] });
    drop("Ηλικία\n5\n");
    await click(`${MAPPING} .ff-btn-primary`);
    await find(NOTICE);
    visit.look();
  },
};

const review: Record<string, Stop> = {
  "review step with errors and list suggestions": async (visit) => {
    vi.spyOn(globalThis, "fetch").mockImplementation(never);
    open(visit, { rest: { aiSuggestEndpoint: "/ai" } });
    await toReview(BAD);
    visit.look();
    for (const index of [0, 2]) {
      fireEvent.click(all(`${REVIEW} button.ff-cell`)[index]);
      await find('[data-filefeed-popups] .ff-btn-primary');
      visit.look();
      fireEvent.click(all('[data-filefeed-popups] .ff-btn-secondary')[0]);
      await waitFor(() => {
        if (all('[data-filefeed-popups] .ff-btn-primary').length > 0) throw new Error("The popover is still open");
      });
    }
  },
  "review step with one error, then with none, then with no rows": async (visit) => {
    open(visit);
    await toReview("Όνομα,Πακέτο\nΆννα,Ω\n");
    visit.look();
    const filters = all(`${REVIEW} [aria-pressed]`);
    fireEvent.click(filters[1]);
    visit.look();
    fireEvent.click(filters[0]);
    await click(`${REVIEW} button.ff-cell`);
    const input = await find<HTMLInputElement>("[data-filefeed-popups] input.ff-input");
    fireEvent.click(input);
    fireEvent.click((await waitFor(() => {
      const options = all('[data-filefeed-popups] [role="option"]');
      if (options.length === 0) throw new Error("The list is not open yet");
      return options;
    }))[0]);
    await click("[data-filefeed-popups] .ff-btn-primary");
    visit.look();
    fireEvent.click(filters[2]);
    visit.look();
    fireEvent.click(filters[0]);
    await click(`${REVIEW} [data-ff-row] td:last-child button`);
    visit.look();
  },
  "review step with an error of every rule": async (visit) => {
    const rule = (rest: Omit<ValidationRule, "message">): Partial<FieldConfig> => ({ validations: [rest] });
    const fields = ([
      ["number"],
      ["email"],
      ["date"],
      ["boolean"],
      ["phone"],
      ["string", rule({ type: "regex", value: "^\\d+$" })],
      ["string", rule({ type: "regex", value: "(" })],
      ["number", rule({ type: "min", value: 9 }), "5"],
      ["number", rule({ type: "max", value: 1 }), "5"],
      ["date", rule({ type: "min", value: "2026-01-01" }), "2025-01-01"],
      ["date", rule({ type: "max", value: "2024-01-01" }), "2025-01-01"],
      ["string", rule({ type: "min", value: 9 })],
      ["string", rule({ type: "max", value: 1 })],
      ["string", rule({ type: "custom", name: "no" })],
      ["string", rule({ type: "custom", name: "breaks" })],
    ] as [FieldConfig["type"], Partial<FieldConfig>?, string?][]).map(([type, rest, value = "ααα"], i) => ({
      value,
      field: { key: `f${i}`, label: `Στήλη ${i}`, type, ...rest },
    }));
    const validationRegistry: ValidationRegistry = { no: () => false, breaks: () => { throw new Error("α"); } };
    open(visit, { fields: fields.map((f) => f.field), rest: { validationRegistry } });
    await toReview(`${fields.map((f) => f.field.label).join()}\n${fields.map((f) => f.value).join()}\n`);
    visit.look();
  },
  "find and replace": async (visit) => {
    open(visit);
    await toReview(GOOD);
    await click(`${REVIEW} [aria-expanded]`);
    visit.look();
    type(all(".ff-find input")[0], "Άννα");
    type(all(".ff-find input")[1], "Εύα");
    visit.look();
    await click(".ff-find .ff-btn-primary");
    visit.look();
  },
  "review step while the rows are processed in parts": async (visit) => {
    open(visit, { processing: { chunkSize: 1 } });
    drop(GOOD);
    await click(`${MAPPING} .ff-btn-primary`);
    await find(REVIEW);
    visit.look();
    await find(`${REVIEW} [data-ff-valid]`);
  },
};

const submitting: Record<string, Stop> = {
  "rows that were submitted": async (visit) => {
    open(visit, { events: { onWorkbookComplete: () => {} } });
    await toReview(GOOD);
    await click(`${REVIEW} .ff-btn-primary`);
    await find(NOTICE);
    visit.look();
  },
  "a submit that fails with no reason": async (visit) => {
    open(visit, { events: { onWorkbookComplete: () => Promise.reject() } });
    await toReview(GOOD);
    await click(`${REVIEW} .ff-btn-primary`);
    await find(NOTICE);
    visit.look();
  },
  "a submit that stops between two parts": async (visit) => {
    const onSubmitChunk = ({ chunkIndex }: { chunkIndex: number }) =>
      chunkIndex === 0 ? Promise.resolve() : Promise.reject(new Error("Όχι."));
    open(visit, { events: { onSubmitChunk }, processing: { chunkSize: 1 } });
    await toReview(GOOD);
    await click(`${REVIEW} .ff-btn-primary`);
    await find(NOTICE);
    visit.look();
  },
};

function Opener() {
  const { openPortal } = useFilefeed();
  return <button id="open" onClick={openPortal}>Ανοίξτε</button>;
}
const around: Record<string, Stop> = {
  "the dialog that closes the importer": async (visit) => {
    render(
      <FilefeedProvider>
        <Opener />
        <FilefeedSheet {...visit.props} config={{ name: "Λίστα", slug: "list", fields: FIELDS }} />
      </FilefeedProvider>
    );
    await click("#open");
    await find(DROP_ZONE);
    drop(GOOD);
    await find(MAPPING);
    visit.look();
    fireEvent.click(all('[role="dialog"] button')[0]);
    await find('[role="dialog"] .ff-btn-danger');
    visit.look();
  },
  "an importer that crashed": async (visit) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    // Text for the code that reads the config, and nothing that React can draw.
    const label = { toLowerCase: () => "α" } as unknown as string;
    open(visit, { fields: [{ key: "a", label, type: "string" }] });
    await find('[role="alert"]');
    visit.look();
  },
};

/** Every state of `FilefeedWorkbook` and `FilefeedSheet`. */
export const IMPORTER_STOPS = { ...firstStep, ...fileErrors, ...pickers, ...mapping, ...review, ...submitting, ...around };

/** Every state of `ValueMappingStep`, which stands alone. */
export const VALUE_MAPPING_STOPS: Record<string, Stop> = {
  "values with and without a suggestion": async (visit) => {
    const enumValues = ["Μικρό μέγεθος", "Μεγάλο μέγεθος", "Κανένα"];
    render(
      <ValueMappingStep
        {...visit.props}
        buckets={[
          {
            fieldKey: "plan",
            fieldLabel: "Πακέτο",
            enumValues,
            values: [
              { value: "ΚΑΝΈΝΑ", count: 1234 },
              { value: "Μέγεθος μικρό", count: 1 },
              { value: "Κανέν", count: 2 },
              { value: "Κανέτο", count: 2 },
              { value: "Ω", count: 1 },
            ],
          },
          { fieldKey: "other", fieldLabel: "Άλλο", enumValues, values: [{ value: "κανένα", count: 3 }] },
        ]}
        onChange={() => {}}
        onBack={() => {}}
        onContinue={() => {}}
      />
    );
    visit.look();
    const input = all(".ff-input")[0];
    fireEvent.click(input);
    type(input, "Ψ");
    visit.look();
    fireEvent.click(all(".ff-btn-primary")[0]);
    visit.look();
  },
};
