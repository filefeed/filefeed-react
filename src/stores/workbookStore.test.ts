import { describe, it, expect, vi } from "vitest";
import { createWorkbookStore } from "./workbookStore";
import type { CreateWorkbookConfig, FieldConfig, FieldMapping, ImportedData, MappingState, PipelineMappings, SheetConfig } from "../types";

const testConfig: CreateWorkbookConfig = {
  name: "Test Workbook",
  sheets: [
    {
      name: "Sheet 1",
      slug: "sheet-1",
      fields: [
        { key: "name", label: "Name", type: "string", required: true },
        { key: "age", label: "Age", type: "number" },
      ],
    },
  ],
};

describe("workbookStore", () => {
  it("creates a store with initial state", () => {
    const store = createWorkbookStore();
    const state = store.getState();
    expect(state.config.name).toBe("");
    expect(state.processedData).toEqual([]);
    expect(state.isLoading).toBe(false);
  });

  it("setConfig updates config and selects first sheet", () => {
    const store = createWorkbookStore();
    store.getState().setConfig(testConfig);
    const state = store.getState();
    expect(state.config.name).toBe("Test Workbook");
    expect(state.currentSheet).toBe("sheet-1");
  });

  it("setImportedData stores data and generates auto-mapping", async () => {
    const store = createWorkbookStore();
    store.getState().setConfig(testConfig);
    store.getState().setImportedData({
      headers: ["Name", "Age"],
      rows: [{ Name: "Alice", Age: "30" }],
    });
    // Auto-mapping is async; wait for the promise to settle
    await new Promise((r) => setTimeout(r, 10));
    const state = store.getState();
    expect(state.importedData).not.toBeNull();
    expect(state.importedData!.headers).toEqual(["Name", "Age"]);
    expect(Object.keys(state.mappingState).length).toBeGreaterThan(0);
  });

  it("clearImportedData resets import state", () => {
    const store = createWorkbookStore();
    store.getState().setConfig(testConfig);
    store.getState().setImportedData({
      headers: ["Name"],
      rows: [{ Name: "Alice" }],
    });
    store.getState().clearImportedData();
    const state = store.getState();
    expect(state.importedData).toBeNull();
    expect(state.mappingState).toEqual({});
    expect(state.processedData).toEqual([]);
  });

  it("updateMapping sets a single mapping", () => {
    const store = createWorkbookStore();
    store.getState().setConfig(testConfig);
    store.getState().setImportedData({
      headers: ["Name Col", "Age Col"],
      rows: [],
    });
    store.getState().updateMapping("Name Col", "name");
    expect(store.getState().mappingState["Name Col"]).toBe("name");
  });

  it("deleteRow removes a row", () => {
    const store = createWorkbookStore();
    store.getState().setProcessedRows([
      { id: "row-0", data: { name: "Alice" }, errors: [], isValid: true },
      { id: "row-1", data: { name: "Bob" }, errors: [], isValid: true },
    ]);
    store.getState().deleteRow("row-0");
    expect(store.getState().processedData).toHaveLength(1);
    expect(store.getState().processedData[0].id).toBe("row-1");
  });

  it("deleteInvalidRows keeps only valid rows", () => {
    const store = createWorkbookStore();
    store.getState().setProcessedRows([
      { id: "row-0", data: { name: "Alice" }, errors: [], isValid: true },
      { id: "row-1", data: { name: "" }, errors: [{ row: 1, field: "name", message: "required", severity: "error" }], isValid: false },
    ]);
    store.getState().deleteInvalidRows();
    expect(store.getState().processedData).toHaveLength(1);
    expect(store.getState().processedData[0].id).toBe("row-0");
  });

  it("reset restores initial state", () => {
    const store = createWorkbookStore();
    store.getState().setConfig(testConfig);
    store.getState().setImportedData({ headers: ["Name"], rows: [{ Name: "A" }] });
    store.getState().reset();
    const state = store.getState();
    expect(state.config.name).toBe("");
    expect(state.importedData).toBeNull();
    expect(state.processedData).toEqual([]);
  });

  it("each store instance has isolated processingRunId", () => {
    const store1 = createWorkbookStore();
    const store2 = createWorkbookStore();
    store1.getState().setConfig(testConfig);
    store2.getState().setConfig(testConfig);

    store1.getState().cancelProcessing();
    expect(store2.getState().isLoading).toBe(false);
  });

  it("setMappingBatch updates all mappings in one call", () => {
    const store = createWorkbookStore();
    store.getState().setConfig(testConfig);
    store.getState().setMappingBatch({ "Col A": "name", "Col B": "age" });
    const state = store.getState();
    expect(state.mappingState["Col A"]).toBe("name");
    expect(state.mappingState["Col B"]).toBe("age");
    expect(state.pipelineMappings?.fieldMappings).toHaveLength(2);
  });

  it("processOnContinue flags every row when a required field has no source column", async () => {
    const store = createWorkbookStore();
    store.getState().setConfig({
      ...testConfig,
      processing: { allowUnmappedRequired: true },
    });
    store.getState().setImportedData({
      headers: ["Years"],
      rows: [{ Years: "30" }, { Years: "41" }],
    });
    await new Promise((r) => setTimeout(r, 10));
    store.getState().setMappingBatch({ Years: "age" });
    await store.getState().processOnContinue();
    const { processedData, validationErrors } = store.getState();
    expect(processedData).toHaveLength(2);
    for (const row of processedData) {
      expect(row.isValid).toBe(false);
      const nameErrors = row.errors.filter((e) => e.field === "name");
      expect(nameErrors).toHaveLength(1);
      expect(nameErrors[0].message).toBe("Name is required and your file has no column for it");
    }
    expect(validationErrors.filter((e) => e.field === "name")).toHaveLength(2);
  });

  it("setAiMappingPending toggles the flag and reset/clearImportedData clear it", () => {
    const store = createWorkbookStore();
    expect(store.getState().aiMappingPending).toBe(false);
    store.getState().setAiMappingPending(true);
    expect(store.getState().aiMappingPending).toBe(true);
    store.getState().clearImportedData();
    expect(store.getState().aiMappingPending).toBe(false);
    store.getState().setAiMappingPending(true);
    store.getState().reset();
    expect(store.getState().aiMappingPending).toBe(false);
  });

  it("checks uniqueness and rules again after an edit, a deletion and a bulk change", async () => {
    const store = createWorkbookStore();
    store.getState().setConfig({
      name: "T",
      sheets: [{ name: "S", slug: "s", fields: [
        { key: "id", label: "ID", type: "string", unique: true },
        { key: "n", label: "N", type: "number", validations: [{ type: "min", value: 1 }] },
        { key: "e", label: "E", type: "enum", enum: ["A", "B"] },
      ] }],
    });
    store.getState().setImportedData({
      headers: ["id", "n", "e"],
      rows: [{ id: "1", n: "5", e: "a" }, { id: "1", n: "0", e: "zz" }, { id: "2", n: "3", e: "zz" }],
    });
    await new Promise((r) => setTimeout(r, 10));
    await store.getState().processOnContinue();
    const codes = () => store.getState().processedData.map((r) => r.errors.map((e) => e.code).sort().join());
    expect(codes()).toEqual(["unique", "enum,min,unique", "enum"]);
    const [a, b, c] = store.getState().processedData.map((r) => r.id);
    store.getState().updateRowData(b, "n", "7");
    expect(store.getState().processedData[1].data.n).toBe(7);
    store.getState().updateRowData(b, "id", "2");
    expect(codes()).toEqual(["", "enum,unique", "enum,unique"]);
    store.getState().bulkApplyValueMappings({ e: { zz: "B" } });
    expect(codes()).toEqual(["", "unique", "unique"]);
    store.getState().deleteRow(c);
    expect(codes()).toEqual(["", ""]);
    expect(a).toBeTruthy();
  });
});

describe("warning about names that two fields share", () => {
  const warnings = (...fields: FieldConfig[]): string[] => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    createWorkbookStore().getState().setConfig({ name: "P", sheets: [{ name: "P", slug: "p", fields }] });
    const messages = warn.mock.calls.map((c) => String(c[0]));
    warn.mockRestore();
    return messages;
  };
  const field = (key: string, label: string, alternativeNames?: string[]): FieldConfig => ({ key, label, type: "string", alternativeNames });

  it("warns once for each name, whatever it is: key, label or other name", () => {
    expect(warnings(field("birth", "Born", ["DOB"]), field("hired", "Hired", ["d.o.b."]))).toEqual([
      '[Filefeed] Fields "birth" and "hired" share the name "d.o.b.", so a column with that name can go to the wrong one.',
    ]);
    expect(warnings(field("email", "Email"), field("mail", "Mail", ["E-mail", "e_mail"]))).toHaveLength(1);
    expect(warnings(field("a", "Full name"), field("full_name", "B"))).toHaveLength(1);
  });

  it("stays quiet when a field repeats its own name, and for different names", () => {
    expect(warnings(field("email", "Email", ["E-mail", "EMAIL"]), field("city", "City", ["#", ""]), field("zip", "ZIP", ["%", " "]))).toEqual([]);
  });

  it("says nothing more about a key that is used twice", () => {
    expect(warnings(field("a", "A"), field("a", "A"))).toEqual(['[Filefeed] Field key "a" is used more than once.']);
  });
});

describe("a saved mapping for some of the fields", () => {
  const field = (key: string, label: string, rest: Partial<FieldConfig> = {}): FieldConfig => ({ key, label, type: "string", ...rest });
  const PEOPLE = [field("name", "Name"), field("email", "Email"), field("phone", "Phone")];

  async function importFile(headers: string[], fieldMappings: FieldMapping[] | undefined, fields = PEOPLE, rest: Partial<SheetConfig> = {}) {
    const store = createWorkbookStore();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    store.getState().setConfig({
      name: "P",
      sheets: [{ name: "P", slug: "p", fields, ...rest, ...(fieldMappings && { pipelineMappings: { fieldMappings } }) }],
    });
    warn.mockRestore();
    store.getState().setImportedData({ headers, rows: [Object.fromEntries(headers.map((h) => [h, `${h}!`]))] });
    const atOnce = { isLoading: store.getState().isLoading, mapping: store.getState().mappingState };
    await vi.waitFor(() => expect(store.getState().isLoading).toBe(false));
    const { mappingState: mapping, pipelineMappings } = store.getState();
    await store.getState().processDataChunked();
    return { atOnce, mapping, fieldMappings: pipelineMappings!.fieldMappings, row: store.getState().processedData[0].data };
  }
  const saved = (...pairs: [string, string][]): FieldMapping[] => pairs.map(([source, target]) => ({ source, target }));

  it("leaves the other columns to the automatic match", async () => {
    const { mapping, row } = await importFile(["Full Name", "Email", "Phone"], saved(["Full Name", "name"]));
    expect(mapping).toEqual({ "Full Name": "name", Email: "email", Phone: "phone" });
    expect(row).toEqual({ name: "Full Name!", email: "Email!", phone: "Phone!" });
  });

  it("is not changed by the match, also when another column has the name of its field", async () => {
    const mappings: FieldMapping[] = [{ source: "Phone", target: "name", transform: "toUpperCase" }];
    const fields = [PEOPLE[0], field("email", "Email", { defaultTransform: "toLowerCase" }), PEOPLE[2]];
    const { mapping, fieldMappings } = await importFile(["Name", "Phone", "Email"], mappings, fields);
    expect(mapping).toEqual({ Name: null, Phone: "name", Email: "email" });
    expect(fieldMappings).toEqual([...mappings, { source: "Email", target: "email", transform: "toLowerCase" }]);
  });

  it("is used at once and as it is when it names every field", async () => {
    const mappings = saved(["A", "name"], ["B", "email"], ["B", "phone"]);
    const { atOnce, mapping, fieldMappings } = await importFile(["A", "B", "Name"], mappings);
    expect(atOnce).toEqual({ isLoading: false, mapping: { A: "name", B: "phone", Name: null } });
    expect(mapping).toEqual(atOnce.mapping);
    expect(fieldMappings).toEqual(mappings);
  });

  it("keeps both fields of a shared source", async () => {
    const { row } = await importFile(["Mail", "Name"], saved(["Mail", "email"], ["Mail", "phone"]));
    expect(row).toEqual({ name: "Name!", email: "Mail!", phone: "Mail!" });
  });

  it("matches the field of a saved source that is not in the file", async () => {
    const { mapping } = await importFile(["Full Name", "E-mail"], saved(["Full Name", "name"], ["Mail 1", "email"]));
    expect(mapping).toEqual({ "Full Name": "name", "E-mail": "email" });
  });

  it("keeps a column out that it names with no field, also when nothing else of it is in the file", async () => {
    const out = saved(["Phone", ""]);
    expect((await importFile(["Full Name", "Email", "Phone"], [...saved(["Full Name", "name"]), ...out])).row).toEqual({
      name: "Full Name!", email: "Email!", phone: null,
    });
    expect((await importFile(["Name", "Phone"], out)).row).toEqual({ name: "Name!", email: null, phone: null });
  });

  it("does not use a second source of a field for another field", async () => {
    const { mapping } = await importFile(["Full Name", "Email"], saved(["Full Name", "name"], ["Email", "name"]));
    expect(mapping).toEqual({ "Full Name": "name", Email: null });
  });

  it("frees the column of a field that is gone from the config", async () => {
    const mappings = saved(["Full Name", "name"], ["Email", "gone"], ["Old", "older"]);
    const { mapping, fieldMappings } = await importFile(["Full Name", "Email", "Old"], mappings);
    expect(mapping).toEqual({ "Full Name": "name", Email: "email", Old: "older" });
    expect(fieldMappings).toEqual(saved(["Full Name", "name"], ["Old", "older"], ["Email", "email"]));
  });

  it("holds with a header that is the name of an object method", async () => {
    const { mapping } = await importFile(["constructor", "Email"], saved(["constructor", "name"]));
    expect(mapping).toEqual({ constructor: "name", Email: "email" });
  });

  it("is completed in a file so wide that the match lets the browser breathe", async () => {
    const fields = Array.from({ length: 100 }, (_, i) => field(`key${i}`, `Column number ${i}`));
    const headers = ["First", ...fields.slice(1).map((f) => f.label)];
    const { atOnce, fieldMappings } = await importFile(headers, saved(["First", "key0"]), fields);
    expect(atOnce.isLoading).toBe(true);
    expect(fieldMappings).toEqual(headers.map((source, i) => ({ source, target: `key${i}` })));
  });

  describe("when the config changes with the file open", () => {
    const HEADERS = ["Full Name", "Email", "Phone", "Phone 1"];
    const configWith = (fieldMappings: FieldMapping[], options?: PipelineMappings["options"], fields = PEOPLE): CreateWorkbookConfig => ({
      name: "P",
      sheets: [{ name: "P", slug: "p", fields, pipelineMappings: { fieldMappings, options } }],
    });
    const settled = (store: ReturnType<typeof createWorkbookStore>) =>
      vi.waitFor(() => expect(store.getState().isLoading).toBe(false));
    const data = { headers: HEADERS, rows: [] };

    it("does not give a field to a column that the user cleared, or to one that had none", async () => {
      const store = createWorkbookStore();
      store.getState().setConfig(configWith(saved(["Full Name", "name"])));
      store.getState().setImportedData(data);
      await settled(store);
      const cleared = { "Full Name": "name", Email: "email", Phone: null, "Phone 1": null };
      store.getState().setMappingBatch(cleared);
      store.getState().setConfig(configWith(saved(["Full Name", "name"], ["Email", "email"])));
      store.getState().setImportedData(data);
      await settled(store);
      expect(store.getState().mappingState).toEqual(cleared);
      // The same file, opened again.
      store.getState().setImportedData({ ...data });
      await settled(store);
      expect(store.getState().mappingState).toEqual({ ...cleared, Phone: "phone" });
    });

    /** Opens the file with the first config, lets `edit` be the user, and gives the store the other configs in one go. */
    async function change(configs: CreateWorkbookConfig[], file: ImportedData, edit?: MappingState) {
      const store = createWorkbookStore();
      const [first, ...rest] = configs;
      store.getState().setConfig(first);
      store.getState().setImportedData(file);
      await settled(store);
      if (edit) store.getState().setMappingBatch(edit);
      for (const next of rest) {
        store.getState().setConfig(next);
        store.getState().setImportedData(file);
      }
      await settled(store);
      return store.getState().mappingState;
    }

    it.each<[string, FieldMapping[]]>([
      ["some of the fields", saved(["Full Name", "name"])],
      ["all the fields there were", saved(["Full Name", "name"], ["Email", "email"])],
    ])("matches a column with a field that is new, with a saved mapping for %s", async (_, mappings) => {
      const configs = [configWith(mappings, undefined, PEOPLE.slice(0, 2)), configWith(mappings)];
      expect(await change(configs, data)).toEqual({ "Full Name": "name", Email: "email", Phone: "phone", "Phone 1": null });
    });

    it("gives the same when the saved mapping arrives after the file as when it was there before", async () => {
      const fields = [field("phone", "Phone"), field("mobile", "Mobile")];
      const file = { headers: ["Phone", "Phone 1"], rows: [] };
      const late = configWith(saved(["Phone", "mobile"]), undefined, fields);
      const expected = { Phone: "mobile", "Phone 1": "phone" };
      expect(await change([late], file)).toEqual(expected);
      expect(await change([configWith([], undefined, fields), late], file)).toEqual(expected);
    });

    it("uses the saved mapping as it is after the user changed something", async () => {
      const config = configWith(saved(["Full Name", "name"]));
      const edit = { "Full Name": "name", Email: null, Phone: "email", "Phone 1": null };
      const expected = { "Full Name": "name", Email: null, Phone: null, "Phone 1": null };
      expect(await change([config, { ...config, name: "Q" }], data, edit)).toEqual(expected);
      expect(await change([configWith(saved(["Full Name", "name"]), undefined, PEOPLE.slice(0, 2)), config], data, edit)).toEqual(expected);
    });

    it.each<[string, (store: ReturnType<typeof createWorkbookStore>) => void]>([
      ["setMapping", (s) => s.getState().setMapping({ "Full Name": "name", Phone: "phone" })],
      ["setMappingBatch", (s) => s.getState().setMappingBatch({ "Full Name": "name", Phone: "phone" })],
      ["updateMapping", (s) => s.getState().updateMapping("Email", null)],
      ["setFieldMappings", (s) => s.getState().setFieldMappings(saved(["Full Name", "name"], ["Phone", "phone"]))],
    ])("counts %s as a change of the user, for the open file only", async (_, edit) => {
      const store = createWorkbookStore();
      store.getState().setConfig(configWith(saved(["Full Name", "name"])));
      store.getState().setImportedData(data);
      await settled(store);
      edit(store);
      store.getState().setConfig(configWith(saved(["Full Name", "name"], ["Phone", "phone"])));
      store.getState().setImportedData(data);
      await settled(store);
      expect(store.getState().mappingState).toEqual({ "Full Name": "name", Email: null, Phone: "phone", "Phone 1": null });
      store.getState().setImportedData({ ...data });
      await settled(store);
      expect(store.getState().mappingState).toMatchObject({ Email: "email" });
    });

    describe("and the user left no column with a field", () => {
      const NOTHING = Object.fromEntries(HEADERS.map((h) => [h, null]));
      const noSaved: CreateWorkbookConfig = { name: "P", sheets: [{ name: "P", slug: "p", fields: PEOPLE }] };
      const empty = configWith([]);
      const some = configWith(saved(["Full Name", "name"]));
      const otherFile = configWith(saved(["Nombre", "name"]));

      it.each<[string, CreateWorkbookConfig[]]>([
        ["an empty one", [some, empty]],
        ["an empty one, in a file that had none", [noSaved, empty]],
        ["none", [some, noSaved]],
        ["one for another file", [some, otherFile]],
        ["an empty one after an older one", [some, configWith(saved(["Email", "email"])), empty]],
      ])("leaves it so with %s as the saved mapping", async (_, configs) => {
        expect(await change(configs, data, NOTHING)).toEqual(NOTHING);
      });

      it("uses a saved mapping that fits", async () => {
        expect(await change([noSaved, some], data, NOTHING)).toEqual({ ...NOTHING, "Full Name": "name" });
      });

      it("matches the file with the fields of another sheet", async () => {
        const other: CreateWorkbookConfig = { name: "P", sheets: [{ name: "Q", slug: "q", fields: PEOPLE.slice(1) }] };
        expect(await change([some, other], data, NOTHING)).toMatchObject({ Email: "email", Phone: "phone" });
      });

      it("matches again after another change, and in the next file", async () => {
        const store = createWorkbookStore();
        store.getState().setConfig(some);
        store.getState().setImportedData(data);
        await settled(store);
        store.getState().setMappingBatch(NOTHING);
        store.getState().setMappingBatch({ ...NOTHING, Phone: "phone" });
        store.getState().setConfig(empty);
        store.getState().setImportedData(data);
        await settled(store);
        expect(store.getState().mappingState).toMatchObject({ Email: "email" });
        store.getState().setMappingBatch(NOTHING);
        store.getState().setImportedData({ ...data });
        await settled(store);
        expect(store.getState().mappingState).toMatchObject({ Email: "email" });
      });

      it.each<[string, (store: ReturnType<typeof createWorkbookStore>) => void]>([
        ["setMapping", (s) => s.getState().setMapping({})],
        ["setMappingBatch", (s) => s.getState().setMappingBatch({})],
        ["updateMapping", (s) => HEADERS.forEach((h) => s.getState().updateMapping(h, null))],
        ["setFieldMappings", (s) => s.getState().setFieldMappings([])],
      ])("counts %s as such a change", async (_, edit) => {
        const store = createWorkbookStore();
        store.getState().setConfig(some);
        store.getState().setImportedData(data);
        await settled(store);
        edit(store);
        store.getState().setConfig(empty);
        store.getState().setImportedData(data);
        await settled(store);
        expect(store.getState().mappingState).toEqual(NOTHING);
      });
    });

    it.each<[string, CreateWorkbookConfig]>([
      ["an empty one", configWith([])],
      ["one for another file", configWith(saved(["Nombre", "name"]))],
    ])("matches again when the saved mapping is %s and the user left a column with a field", async (_, next) => {
      const mapping = await change([configWith(saved(["Full Name", "name"])), next], data, { "Full Name": "name", Email: null });
      expect(mapping).toMatchObject({ Email: "email", Phone: "phone" });
    });

    it("finishes the match when the config changes more than once while it runs", async () => {
      const wide = Array.from({ length: 100 }, (_, i) => field(`key${i}`, `Column number ${i}`));
      const headers = ["First", ...wide.slice(1).map((f) => f.label)];
      const config = configWith(saved(["First", "key0"]), undefined, wide);
      const mapping = await change([config, { ...config, name: "Q" }, { ...config, name: "R" }], { headers, rows: [] });
      expect(mapping).toEqual(Object.fromEntries(headers.map((h, i) => [h, `key${i}`])));
    });

    it("keeps the result of the last config when an earlier match ends late, and the options of the saved mapping", async () => {
      const wide = Array.from({ length: 100 }, (_, i) => field(`key${i}`, `Column number ${i}`));
      const headers = ["First", ...wide.slice(1).map((f) => f.label)];
      const file = { headers, rows: [] };
      const store = createWorkbookStore();
      store.getState().setConfig(configWith(saved(["First", "key0"]), undefined, wide));
      store.getState().setImportedData(file);
      const two = wide.slice(0, 2);
      const mappings = saved(["First", "key1"], ["Column number 7", "key0"]);
      store.getState().setConfig(configWith(mappings, { delimiter: ";" }, two));
      store.getState().setImportedData(file);
      await new Promise((r) => setTimeout(r, 100));
      expect(store.getState().pipelineMappings).toEqual({ fieldMappings: mappings, options: { delimiter: ";" } });
      store.getState().setConfig(configWith(mappings.slice(0, 1), { delimiter: ";" }, two));
      store.getState().setImportedData({ headers: ["First", "Key 0"], rows: [] });
      await settled(store);
      expect(store.getState().pipelineMappings).toEqual({
        fieldMappings: saved(["First", "key1"], ["Key 0", "key0"]),
        options: { delimiter: ";" },
      });
    });
  });

  it("does not match the column with the error messages", async () => {
    const fields = [PEOPLE[0], field("error", "Error")];
    const { mapping } = await importFile(["Full Name", "Errors", "Shoe size"], saved(["Full Name", "name"]), fields);
    expect(mapping).toEqual({ "Full Name": "name", Errors: null, "Shoe size": null });
  });
});

describe("a column with the header of one field and the key of another", () => {
  const fields: FieldConfig[] = [
    { key: "email", label: "Login", type: "string" },
    { key: "mail2", label: "Email", type: "string" },
  ];
  it.each<[string[], Record<string, string>]>([
    [["Email"], { Email: "mail2" }],
    [["Email", "Login"], { Email: "mail2", Login: "email" }],
    [["Login", "Email"], { Email: "mail2", Login: "email" }],
    // Not the header of a file of ours: the first field with the name, as before.
    [["email"], { email: "email" }],
  ])("goes to the field with the header: %j", async (headers, expected) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const store = createWorkbookStore();
    store.getState().setConfig({ name: "P", sheets: [{ name: "P", slug: "p", fields }] });
    warn.mockRestore();
    store.getState().setImportedData({ headers, rows: [] });
    await vi.waitFor(() => expect(store.getState().isLoading).toBe(false));
    expect(store.getState().mappingState).toEqual(expected);
  });
});
