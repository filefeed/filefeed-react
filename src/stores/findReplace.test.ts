import { beforeEach, describe, expect, it, vi } from "vitest";
import { createWorkbookStore } from "./workbookStore";
import { applyUniquenessChecks } from "../utils/dataProcessing";
import type { FindReplaceRequest } from "../utils/findReplace";
import type { FieldConfig, ProcessingOptions } from "../types";

vi.mock("../utils/dataProcessing", async (importOriginal) => {
  const original = await importOriginal<typeof import("../utils/dataProcessing")>();
  return { ...original, applyUniquenessChecks: vi.fn(original.applyUniquenessChecks) };
});
const uniqueCheck = vi.mocked(applyUniquenessChecks);
beforeEach(() => void uniqueCheck.mockClear());

type Row = Record<string, string>;

/** A store with the rows of a file, mapped and processed. Headers are the field keys. */
async function processed(fields: FieldConfig[], rows: Row[], processing?: ProcessingOptions) {
  const store = createWorkbookStore();
  store.getState().setConfig({ name: "T", sheets: [{ name: "S", slug: "s", fields }], processing });
  await load(store, rows);
  return store;
}
async function load(store: ReturnType<typeof createWorkbookStore>, rows: Row[]) {
  store.getState().setImportedData({ headers: Object.keys(rows[0]), rows });
  await new Promise((r) => setTimeout(r, 0));
  expect(await store.getState().processOnContinue()).toBe(true);
}
type Store = Awaited<ReturnType<typeof processed>>;

const replace = (store: Store, request: Partial<FindReplaceRequest>) => {
  const fieldKeys = store.getState().config.sheets[0].fields.map((f) => f.key);
  return store.getState().replaceInRows({ find: "", replaceWith: "", match: "cell", fieldKeys, ...request });
};
const column = (store: Store, key: string) => store.getState().processedData.map((r) => r.data[key]);
const codes = (store: Store) => store.getState().processedData.map((r) => r.errors.map((e) => e.code).join());

const text = (key: string, rest: Partial<FieldConfig> = {}): FieldConfig => ({ key, label: key, type: "string", ...rest });
const date = (key: string): FieldConfig => ({ key, label: key, type: "date" });

describe("replaceInRows", () => {
  it("clears N/A in a whole date column", async () => {
    const store = await processed([text("name"), date("hired")], Array.from({ length: 500 }, (_, i) => ({
      name: `P${i}`, hired: "N/A",
    })));
    expect(store.getState().validationErrors).toHaveLength(500);
    expect(replace(store, { find: "N/A" })).toBe(500);
    expect(store.getState().validationErrors).toEqual([]);
    expect(store.getState().processedData.every((r) => r.isValid && r.data.hired === null)).toBe(true);
  });

  it("changes a part of longer values, taken as plain text", async () => {
    const store = await processed([text("company")], [
      { company: "Acme Ltd." }, { company: "Ltd. Ltd. Oslo" }, { company: "Ltds of Oslo" }, { company: "Bolt" },
    ]);
    expect(replace(store, { find: "Ltd.", replaceWith: "Ltd", match: "part" })).toBe(2);
    expect(column(store, "company")).toEqual(["Acme Ltd", "Ltd Ltd Oslo", "Ltds of Oslo", "Bolt"]);
    replace(store, { find: "bolt", replaceWith: "$& (c) $1" });
    expect(column(store, "company")[3]).toBe("$& (c) $1");
  });

  it("ignores case and outer spaces, and keeps the spaces inside", async () => {
    const store = await processed([text("v"), { key: "n", label: "n", type: "number" }], [
      { v: "Ørsted", n: " n/a " }, { v: "a b c", n: "N/A" }, { v: "N/A or so", n: "1" },
    ]);
    expect(replace(store, { find: " n/A  ", replaceWith: "0" })).toBe(2);
    expect(column(store, "n")).toEqual([0, 0, 1]);
    expect(replace(store, { find: "øRSTED", replaceWith: "Orsted" })).toBe(1);
    expect(replace(store, { find: " ", match: "part" })).toBe(2);
    expect(column(store, "v")).toEqual(["Orsted", "abc", "N/Aorso"]);
  });

  it("finds nothing with an empty search", async () => {
    const store = await processed([text("a"), text("b")], [{ a: "x", b: "" }]);
    const before = store.getState().processedData;
    for (const match of ["cell", "part"] as const) expect(replace(store, { find: "", match, replaceWith: "y" })).toBe(0);
    expect(replace(store, { find: "  ", replaceWith: "y" })).toBe(0);
    expect(store.getState().processedData).toBe(before);
  });

  it("leaves the other columns alone", async () => {
    const store = await processed([text("a"), text("b")], [{ a: "x", b: "x" }, { a: "y", b: "x" }]);
    expect(replace(store, { find: "x", replaceWith: "z", fieldKeys: ["b"] })).toBe(2);
    expect(column(store, "a")).toEqual(["x", "y"]);
    expect(column(store, "b")).toEqual(["z", "z"]);
  });

  it("checks duplicates again in both directions", async () => {
    const store = await processed([text("id", { unique: true })], [{ id: "1" }, { id: "1-a" }, { id: "2" }]);
    expect(codes(store)).toEqual(["", "", ""]);
    replace(store, { find: "-a", match: "part" });
    expect(codes(store)).toEqual(["unique", "unique", ""]);

    const other = await processed([text("id", { unique: true }), text("x")], [{ id: "7", x: "" }, { id: "7 ", x: "" }, { id: "8", x: "" }]);
    expect(codes(other)).toEqual(["unique", "unique", ""]);
    // Both get the same new value, so they stay a pair. Clearing them ends it.
    replace(other, { find: "7", replaceWith: "9" });
    expect(codes(other)).toEqual(["unique", "unique", ""]);
    replace(other, { find: "9" });
    expect(codes(other)).toEqual(["", "", ""]);
  });

  it("applies the rules of the row again", async () => {
    const store = await processed(
      [text("name", { required: true }), { key: "age", label: "age", type: "number", validations: [{ type: "min", value: 18 }] }],
      [{ name: "-", age: "1 7" }, { name: "Ann", age: "20" }]
    );
    expect(codes(store)).toEqual(["type", ""]);
    replace(store, { find: " ", match: "part", fieldKeys: ["age"] });
    replace(store, { find: "-", fieldKeys: ["name"] });
    expect(codes(store)).toEqual(["required,min", ""]);
  });

  it("does not count a cell that matches and keeps its value", async () => {
    const store = await processed(
      [{ key: "s", label: "s", type: "enum", enum: ["Active", "Closed"] }, { key: "n", label: "n", type: "number" }],
      [{ s: "Active", n: "1020.5" }, { s: "actif", n: "3" }]
    );
    const before = store.getState().processedData;
    expect(replace(store, { find: "active", replaceWith: "ACTIVE" })).toBe(0);
    expect(replace(store, { find: "1020.5", replaceWith: "1020,5" })).toBe(0);
    expect(store.getState().processedData).toBe(before);
    expect(replace(store, { find: "acti", replaceWith: "Acti", match: "part" })).toBe(1);
  });

  describe("dates", () => {
    const MONTH_FIRST = [{ hired: "12/25/2026" }, { hired: "03/04/2026x" }];

    it("reads a repaired date in the order of its column", async () => {
      const store = await processed([date("hired")], MONTH_FIRST);
      expect(column(store, "hired")).toEqual(["2026-12-25", "03/04/2026x"]);
      replace(store, { find: "x", match: "part" });
      expect(column(store, "hired")[1]).toBe("2026-03-04");
    });

    it("reads a date typed by hand in the order of its column", async () => {
      const store = await processed([date("hired")], MONTH_FIRST);
      store.getState().updateRowData("row-1", "hired", "03/04/2026");
      expect(column(store, "hired")[1]).toBe("2026-03-04");
    });

    it("finds the order by the source column, whatever its header is", async () => {
      const store = await processed([date("hired"), date("left")], [
        { "Hired on": "12/25/2026", "Left on": "25/12/2026" }, { "Hired on": "?", "Left on": "?" },
      ]);
      store.getState().setMappingBatch({ "Hired on": "hired", "Left on": "left" });
      await store.getState().processOnContinue();
      replace(store, { find: "?", replaceWith: "03/04/2026" });
      expect(store.getState().processedData[1].data).toEqual({ hired: "2026-03-04", left: "2026-04-03" });
    });

    it("keeps the format of the grid first", async () => {
      const store = await processed([date("hired")], MONTH_FIRST, { dateOutputFormat: "dd/MM/yyyy" });
      store.getState().updateRowData("row-0", "hired", "03/04/2026");
      replace(store, { find: "x", match: "part" });
      expect(column(store, "hired")).toEqual(["03/04/2026", "03/04/2026"]);
      store.getState().updateRowData("row-0", "hired", "3-4-26");
      expect(column(store, "hired")[0]).toBe("04/03/2026");
    });

    it("does not carry the order over to the next file", async () => {
      const store = await processed([date("hired")], MONTH_FIRST);
      await load(store, [{ hired: "?" }]);
      replace(store, { find: "?", replaceWith: "03/04/2026" });
      expect(column(store, "hired")).toEqual(["2026-04-03"]);
      await load(store, MONTH_FIRST);
      store.getState().reset();
      expect(store.getState().dateOrders).toEqual({});
    });

    it("lets dateInputOrder win over the column", async () => {
      const store = await processed([date("hired")], MONTH_FIRST, { dateInputOrder: "dmy" });
      replace(store, { find: "x", match: "part" });
      expect(column(store, "hired")[1]).toBe("2026-04-03");
    });
  });

  it("does 100,000 rows in one pass with one unique check", async () => {
    const store = await processed([text("id", { unique: true }), text("note")], [{ id: "a", note: "b" }]);
    store.getState().setProcessedRows(Array.from({ length: 100_000 }, (_, i) => ({
      id: `row-${i}`, data: { id: `id ${i}`, note: "N/A" }, errors: [], isValid: true,
    })));
    uniqueCheck.mockClear();
    const changes = vi.fn();
    store.subscribe(changes);
    expect(replace(store, { find: "n/a" })).toBe(100_000);
    expect(uniqueCheck).toHaveBeenCalledTimes(1);
    expect(changes).toHaveBeenCalledTimes(1);
  }, 30_000);
});
