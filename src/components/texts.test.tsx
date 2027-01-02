import React, { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import FilefeedWorkbook from "./FilefeedWorkbook";
import { FilefeedSheet } from "./FilefeedSheet";
import { describeSource } from "./SourcePicker";
import { ValueMappingStep } from "./ValueMappingStep";
import { useFilefeed } from "../hooks/useFilefeed";
import { FilefeedProvider } from "../provider/FilefeedProvider";
import { TRANSFORM_LABELS, defaultTexts } from "../index";
import type { FilefeedTexts } from "../index";
import { ENGLISH, createLanguage } from "../texts";
import { createWorkbookStore, rowReplacer } from "../stores/workbookStore";
import { validateFieldWithRegistry } from "../utils/dataProcessing";
import { gridToImportedData } from "../utils/fileParsing";
import type {
  CreateWorkbookConfig, DataRow, FieldConfig, FilefeedEvents, FilefeedWorkbookRef, ProcessingOptions, ValidationError,
} from "../types";

const GERMAN: Partial<FilefeedTexts> = {
  dropLabel: "Dateiablage",
  dropManual: "Von Hand eingeben",
  mappingContinue: "Weiter",
  reviewTitle: "Prüfen",
  reviewSubmitRows: ({ count }, write) => `${write(count)} ${count === 1 ? "Zeile" : "Zeilen"} senden`,
  manualSubmitRows: "{count} Zeilen senden",
  reviewDownload: "Fehler herunterladen",
  reviewReplace: "Suchen und ersetzen",
  replaceFind: "Suchen",
  replaceWith: "Ersetzen durch",
  replaceConfirm: "{count} ersetzen",
  booleanTrue: "Ja",
  booleanFalse: "Nein",
  errorsFileHeader: "Fehler",
  errorsFileName: "{slug}-fehler.xlsx",
  submitDone: "{count} gesendet",
  ruleRequired: "{label} fehlt",
  ruleEmail: "{label} ist keine Adresse",
  ruleUnique: "{label}: {value} gibt es schon",
};
const FIELDS: FieldConfig[] = [
  { key: "name", label: "Name", type: "string", required: true },
  { key: "mail", label: "Mail", type: "email", unique: true },
  { key: "active", label: "Aktiv", type: "boolean" },
];
const BAD = "Name,Mail,Aktiv\n,a@x.de,1\nBob,a@x.de,0\nCid,nope,1\n";
const ERRORS = [
  { row: 0, field: "name", code: "required", message: "Name fehlt", severity: "error" },
  { row: 0, field: "mail", code: "unique", message: "Mail: a@x.de gibt es schon", severity: "error" },
  { row: 1, field: "mail", code: "unique", message: "Mail: a@x.de gibt es schon", severity: "error" },
  { row: 2, field: "mail", code: "type", message: "Mail ist keine Adresse", severity: "error" },
];

interface Setup {
  texts?: Partial<FilefeedTexts>;
  locale?: string;
  events?: FilefeedEvents;
  fields?: FieldConfig[];
  processing?: ProcessingOptions;
  rest?: Partial<CreateWorkbookConfig>;
}
const ref = createRef<FilefeedWorkbookRef>();
const importer = ({ texts = GERMAN, locale, events, fields = FIELDS, processing, rest }: Setup = {}) => (
  <FilefeedWorkbook
    ref={ref}
    // New objects on every render, as in an app that writes them inline.
    config={{ name: "Leute", sheets: [{ name: "Leute", slug: "leute", fields }], processing, ...rest }}
    texts={{ ...texts }}
    locale={locale}
    events={events}
  />
);
const click = async (name: string | RegExp) =>
  fireEvent.click(await waitFor(() => {
    const button = screen.getByRole("button", { name }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    return button;
  }));
const drop = (content: string | Blob, name = "leute.csv") =>
  fireEvent.drop(screen.getByLabelText("Dateiablage"), { dataTransfer: { files: [new File([content], name)] } });
async function toReview(text: string) {
  drop(text);
  await click("Weiter");
  await screen.findByText("Prüfen");
}

describe("texts of the host app in the messages", () => {
  it("are in the errors of a file, with the same codes", async () => {
    const onValidationComplete = vi.fn<(errors: ValidationError[]) => void>();
    render(importer({ events: { onValidationComplete } }));
    await toReview(BAD);
    expect(onValidationComplete.mock.calls[0][0]).toEqual(ERRORS);
    expect(screen.getByLabelText("Name fehlt")).toBeTruthy();
  });

  it("are in the errors of rows typed by hand", async () => {
    const onWorkbookComplete = vi.fn<(rows: DataRow[]) => void>();
    render(importer({ events: { onWorkbookComplete }, processing: { allowInvalidRows: true } }));
    await click("Von Hand eingeben");
    fireEvent.paste(screen.getByLabelText("Name, row 1"), {
      clipboardData: { getData: () => "\ta@x.de\t1\nBob\ta@x.de\t0\nCid\tnope\t1\n" },
    });
    await click("3 Zeilen senden");
    await screen.findByText("3 gesendet");
    expect(onWorkbookComplete.mock.calls[0][0].flatMap((r) => r.errors)).toEqual(ERRORS);
  });

  it("stay when a cell changes, and after the importer starts again", async () => {
    render(importer());
    await toReview(BAD);
    const mail = screen.getAllByLabelText("Mail")[2];
    fireEvent.change(mail, { target: { value: "a@x.de" } });
    fireEvent.blur(mail);
    expect(screen.getAllByLabelText("Mail: a@x.de gibt es schon")).toHaveLength(3);
    act(() => ref.current!.reset());
    await toReview(BAD);
    expect(screen.getByLabelText("Mail ist keine Adresse")).toBeTruthy();
  });

  it("give way to the message that is written on a rule", async () => {
    const onValidationComplete = vi.fn<(errors: ValidationError[]) => void>();
    const texts = { ...GERMAN, ruleMinLength: "{label} ist zu kurz", ruleRegex: "{label} passt nicht" };
    const fields: FieldConfig[] = [
      { key: "a", label: "A", type: "string", validations: [{ type: "min", value: 5, message: "Own words" }] },
      { key: "b", label: "B", type: "string", validations: [{ type: "min", value: 5 }, { type: "regex", value: "^\\d+$" }] },
    ];
    render(importer({ texts, fields, events: { onValidationComplete } }));
    await toReview("A,B\nx,y\n");
    expect(onValidationComplete.mock.calls[0][0].map((e) => [e.code, e.message])).toEqual([
      ["min", "Own words"],
      ["min", "B ist zu kurz"],
      ["regex", "B passt nicht"],
    ]);
  });
});

it("writes the limit of a rule as it is in the config, whatever the locale", () => {
  const language = createLanguage({ ruleMin: "{label} ≥ {limit}" }, "de-DE");
  const messageFor = (value: number) => {
    const field: FieldConfig = { key: "a", label: "A", type: "number", validations: [{ type: "min", value }] };
    return validateFieldWithRegistry(-1, field, 0, {}, undefined, { language })[0].message;
  };
  expect([1990, 0.0001].map(messageFor)).toEqual(["A ≥ 1990", "A ≥ 0.0001"]);
});

describe("texts that change or are left out", () => {
  it("shows the new ones at once and keeps the data", async () => {
    const view = render(importer());
    await toReview("Name,Mail\nAnn,a@x.de\n");
    view.rerender(importer({ texts: { reviewTitle: "Vérifier" } }));
    expect(screen.getByText("Vérifier")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Submit 1 row" })).toBeTruthy();
    const name = screen.getByLabelText("Name");
    fireEvent.change(name, { target: { value: "" } });
    fireEvent.blur(name);
    expect(screen.getByLabelText("Name is required")).toBeTruthy();
  });

  it("does not check typed rows again when the host renders with the same texts", async () => {
    const no = vi.fn(() => true);
    const fields: FieldConfig[] = [{ key: "a", label: "A", type: "string", validations: [{ type: "custom", name: "no" }] }];
    const rest = { validationRegistry: { no } };
    const view = render(importer({ fields, rest }));
    await click("Von Hand eingeben");
    fireEvent.change(screen.getByLabelText("A, row 1"), { target: { value: "x" } });
    const calls = no.mock.calls.length;
    view.rerender(importer({ fields, rest }));
    expect(no.mock.calls.length).toBe(calls);
    view.rerender(importer({ fields, rest, texts: { ...GERMAN, ruleCustom: "{label} geht nicht" } }));
    expect(no.mock.calls.length).toBeGreaterThan(calls);
  });
});

describe("the locale", () => {
  const rows = `Name\n${"x\n".repeat(1234)}`;
  it.each([
    [undefined, "1,234 Zeilen senden", "The file is 3.3 MB. The limit is 1.5 MB."],
    ["de-DE", "1.234 Zeilen senden", "The file is 3,3 MB. The limit is 1,5 MB."],
  ])("%s writes %s", async (locale, submit, size) => {
    const view = render(importer({ locale }));
    await toReview(rows);
    expect(screen.getByRole("button", { name: submit })).toBeTruthy();
    view.unmount();

    render(importer({ locale, processing: { maxFileSize: 1_572_864 } }));
    const file = Object.defineProperty(new File(["x"], "a.csv"), "size", { value: 3_500_000 });
    fireEvent.drop(screen.getByLabelText("Dateiablage"), { dataTransfer: { files: [file] } });
    expect(await screen.findByText(size)).toBeTruthy();
  });

  it("reaches the importer inside FilefeedSheet", async () => {
    const Open = () => {
      const { openPortal } = useFilefeed();
      return <button onClick={openPortal}>Import</button>;
    };
    const sheet = { name: "Leute", slug: "leute", fields: [{ key: "name", type: "string", label: "Name" }] } as const;
    render(<FilefeedProvider><Open /><FilefeedSheet config={sheet} texts={GERMAN} locale="de-DE" /></FilefeedProvider>);
    await click("Import");
    await screen.findByLabelText("Dateiablage");
    await toReview(rows);
    expect(screen.getByRole("button", { name: "1.234 Zeilen senden" })).toBeTruthy();
  });

  it("does not group what was never grouped", () => {
    const sheets = Array.from({ length: 1200 }, (_, i) => ({ name: `s${i}`, rows: [], rowCount: 1, columnCount: 1 }));
    const source = { file: new File([], "a.xlsx"), isCSV: false, sheets, options: {} };
    expect(describeSource(source, { headers: [], rows: [], sheetName: "s1000", headerRow: 1234 }, ENGLISH)).toBe(
      'Sheet "s1000", 1001 of 1200. Headers in row 1234.'
    );
  });

  it("is in the messages of the file errors", () => {
    const read = (locale?: string) => () =>
      gridToImportedData([["A"], ...Array.from({ length: 1234 }, () => ["x"])], { name: "a.csv", type: "csv" }, 1000, {
        language: createLanguage({}, locale),
      });
    expect(read()).toThrow("The file has 1,234 rows. The limit is 1,000.");
    expect(read("de-DE")).toThrow("The file has 1.234 rows. The limit is 1.000.");
  });

  it("falls back to en-US, with a warning, when the browser does not know the tag", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(createLanguage({}, "de_DE").write(1234)).toBe("1,234");
    expect(warn.mock.calls[0][0]).toContain('"de_DE"');
  });

  it("and the texts are props of ValueMappingStep too", () => {
    render(
      <ValueMappingStep
        buckets={[{ fieldKey: "a", fieldLabel: "A", enumValues: ["x"], values: [{ value: "y", count: 1234 }] }]}
        onChange={() => {}}
        onBack={() => {}}
        onContinue={() => {}}
        locale="de-DE"
        texts={{ valuesTitle: "Werte zuordnen" }}
      />
    );
    expect(screen.getByText("Werte zuordnen")).toBeTruthy();
    expect(screen.getByText("1.234 rows")).toBeTruthy();
  });
});

describe("places in a text", () => {
  it("are filled once, so a value that looks like a place stays as it is", () => {
    const { say } = createLanguage({ ruleUnique: "{value} {label} {other} {value}" });
    expect(say("ruleUnique", { label: "$&", value: "{label}" })).toBe("{label} $& {other} {label}");
  });

  it("are checked by the compiler", () => {
    const texts: Partial<FilefeedTexts>[] = [
      { mappingContinue: "Weiter", "transformLabel.mine": "Meins" },
      { ruleMin: ({ label, limit }) => `${label}: ${limit}` },
      // @ts-expect-error there is no such text
      { mappingGoOn: "Weiter" },
      // @ts-expect-error this text has no such place
      { ruleMin: ({ lable }) => lable },
    ];
    expect(texts).toHaveLength(4);
  });
});

describe("names of transforms", () => {
  afterEach(() => {
    delete TRANSFORM_LABELS.half;
    TRANSFORM_LABELS.trim = "Trim extra spaces";
  });

  it("come from texts, then from TRANSFORM_LABELS, then from the key", () => {
    TRANSFORM_LABELS.half = "Cut in half";
    TRANSFORM_LABELS.trim = "Cut the spaces";
    const { transformLabel, transformExample } = createLanguage({ "transformLabel.toLowerCase": "Klein" });
    expect(["toLowerCase", "trim", "half", "other"].map(transformLabel)).toEqual(["Klein", "Cut the spaces", "Cut in half", "other"]);
    expect(createLanguage({ "transformLabel.half": "Halb" }).transformLabel("half")).toBe("Halb");
    expect([transformExample("toLowerCase"), transformExample("other")]).toEqual(["BARRY → barry", undefined]);
  });
});

describe("the file of rows with errors", () => {
  const original = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
  afterEach(() => {
    URL.createObjectURL = original.create;
    URL.revokeObjectURL = original.revoke;
  });

  it("has the name and the header of the host app, and comes back with no column to match", async () => {
    let blob = new Blob();
    let name = "";
    URL.createObjectURL = (b: Blob) => {
      blob = b;
      return "blob:test";
    };
    URL.revokeObjectURL = () => {};
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      name = this.download;
    });
    const onDataImported = vi.fn();
    // "Fehlers" is so near to the header that only the check of the header keeps the messages out of it.
    const fields: FieldConfig[] = [...FIELDS, { key: "note", label: "Fehlers", type: "string" }];
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}"));
    // And the last row would be taken for a row of hints if its messages counted.
    const texts = { ...GERMAN, ruleEmail: "{label} must be a valid Adresse" };
    const setup = { fields, texts, events: { onDataImported }, processing: { autoDetectMetadataRow: true } };
    const view = render(importer(setup));
    await toReview(`${BAD},nope,\n`);
    await click("Fehler herunterladen");
    await waitFor(() => expect(name).toBe("leute-fehler.xlsx"));
    view.unmount();

    render(importer({ ...setup, rest: { aiColumnSuggestEndpoint: "/ai" } }));
    drop(blob, name);
    await waitFor(() => expect(onDataImported).toHaveBeenCalledTimes(2));
    expect(onDataImported.mock.calls[1][0].headers).toEqual(["Name", "Mail", "Aktiv", "Fehler"]);
    expect(onDataImported.mock.calls[1][0].rows).toHaveLength(4);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]!.body)).headers).toEqual(["Name", "Mail", "Aktiv"]);
    expect(document.querySelector('[data-ff-mapping-row="Fehler"]')!.getAttribute("data-ff-mapped")).toBe("false");
  });
});

it("are in the second read of a file, after the user picks another header row", async () => {
  const onDataImported = vi.fn();
  render(importer({ texts: { ...GERMAN, fileUnnamedColumn: "Spalte {number}" }, events: { onDataImported } }));
  drop("Liste,\nName,\nAnn,5\n");
  await click("Change the header row");
  fireEvent.click(await screen.findByRole("radio", { name: /^Row 2:/ }));
  await click("Use row 2 as headers");
  await waitFor(() => expect(onDataImported).toHaveBeenCalledTimes(2));
  expect(onDataImported.mock.calls.map(([d]) => d.headers)).toEqual([["Liste", "Spalte 2"], ["Name", "Spalte 2"]]);
});

describe("a yes or no", () => {
  it("is found as true or false where the grid shows it so, in a column of another type", () => {
    const store = createWorkbookStore();
    const fields: FieldConfig[] = [{ key: "n", label: "N", type: "number" }, { key: "b", label: "B", type: "boolean" }];
    store.getState().setLanguage(createLanguage(GERMAN));
    store.getState().setConfig({ name: "A", sheets: [{ name: "A", slug: "a", fields }] });
    const row = { id: "row-0", data: { n: true, b: true }, errors: [], isValid: false };
    const changes = (find: string) =>
      rowReplacer(store.getState(), { find, replaceWith: "", match: "cell", fieldKeys: ["n", "b"] })(row);
    expect([changes("true"), changes("Ja")]).toEqual([{ n: null }, { b: null }]);
  });


  it("is shown, found and replaced with the texts of the host app, and stays true or false in the rows", async () => {
    const onWorkbookComplete = vi.fn<(rows: DataRow[]) => void>();
    render(importer({ events: { onWorkbookComplete } }));
    await toReview("Name,Aktiv\nAnn,true\nBob,false\n");
    expect((screen.getAllByLabelText("Aktiv") as HTMLSelectElement[]).map((s) => s.selectedOptions[0].text)).toEqual(["Ja", "Nein"]);
    await click("Suchen und ersetzen");
    fireEvent.change(screen.getByLabelText("Suchen"), { target: { value: "nein" } });
    fireEvent.change(screen.getByLabelText("Ersetzen durch"), { target: { value: "ja" } });
    await click("1 ersetzen");
    await click("2 Zeilen senden");
    await screen.findByText("2 gesendet");
    expect(onWorkbookComplete.mock.calls[0][0].map((r) => r.data.active)).toEqual([true, true]);
  });
});

it("defaultTexts has the English text of every key", () => {
  expect(defaultTexts.mappingContinue).toBe("Continue");
  expect(defaultTexts["transformLabel.trim"]).toBe("Trim extra spaces");
});
