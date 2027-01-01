import { describe, it, expect, vi } from "vitest";
import { createWorkbookStore } from "./workbookStore";
import type { CreateWorkbookConfig, FieldConfig } from "../types";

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
