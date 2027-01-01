import { afterEach, describe, expect, it, vi } from "vitest";
import * as XLSX from "xlsx";
import { buildManualRows } from "../hooks/useManualEntry";
import type { FieldConfig, ValidationRegistry, ValidationRule } from "../types";
import { applyUniquenessChecks, processRowBatch } from "./dataProcessing";
import { gridToImportedData, parseCSV, parseExcel } from "./fileParsing";

const registry: ValidationRegistry = {
  no: () => false,
  says: () => "Not on Sundays",
  object: () => ({ row: 0, field: "f", message: "", severity: "warning" }),
  breaks: () => {
    throw new Error("x");
  },
};

const field = (type: FieldConfig["type"], rule?: ValidationRule, rest: Partial<FieldConfig> = {}): FieldConfig => ({
  key: "f",
  label: "Start",
  type,
  ...(rule ? { validations: [rule] } : {}),
  ...rest,
});

const RULES: [string, FieldConfig, unknown, string][] = [
  ["required", field("string", undefined, { required: true }), "", "Start is required"],
  ["type", field("number"), "abc", "Start must be a valid number"],
  ["type", field("email"), "abc", "Start must be a valid email address"],
  ["type", field("date"), "abc", "Start must be a valid date"],
  ["type", field("boolean"), "maybe", "Start must be true or false"],
  ["type", field("phone"), "12", "Start must be a valid phone number (7-15 digits)"],
  ["enum", field("enum", undefined, { enum: ["Free", "Pro"] }), "x", "Start must be one of: Free, Pro"],
  ["regex", field("string", { type: "regex", value: "^\\d+$" }), "x", "Start is not in the expected format"],
  ["regex", field("string", { type: "regex", value: "(" }), "x", "Invalid regex pattern: ("],
  ["min", field("number", { type: "min", value: 1000 }), 5, "Start must be at least 1000"],
  ["max", field("number", { type: "max", value: "1000.50" }), 5000, "Start must be at most 1000.50"],
  ["min", field("date", { type: "min", value: "2026-01-01" }), "2025-01-01", "Start must be on or after 2026-01-01"],
  ["max", field("date", { type: "max", value: "2024-01-01" }), "2025-01-01", "Start must be on or before 2024-01-01"],
  ["min", field("string", { type: "min", value: 1000 }), "x", "Start must be at least 1000 characters"],
  ["max", field("string", { type: "max", value: 1 }), "xyz", "Start must be at most 1 characters"],
  ["custom", field("string", { type: "custom", name: "no" }), "x", "Start is not valid"],
  ["custom", field("string", { type: "custom", name: "says" }), "x", "Not on Sundays"],
  ["custom", field("string", { type: "custom", name: "object" }), "x", "Start is not valid"],
  ["custom", field("string", { type: "custom", name: "breaks" }), "x", "Start: custom validator threw an error"],
];

const errorsOf = (f: FieldConfig, value: unknown, source = "f") =>
  processRowBatch([{ [source]: value }], 0, [f], { fieldMappings: [{ source: "f", target: "f" }] }, {}, undefined, registry)[0].errors;
const messageOf = async (read: () => unknown) => {
  try {
    await read();
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("It was read.");
};

describe("messages with no texts from the host app", () => {
  it.each(RULES)("%s: %#", (code, f, value, message) => {
    expect(errorsOf(f, value)).toEqual([expect.objectContaining({ code, message })]);
  });

  it("says which required field has no column", () => {
    expect(errorsOf(field("string", undefined, { required: true }), "x", "other")).toMatchObject([
      { code: "unmapped", message: "Start is required and your file has no column for it" },
    ]);
  });

  it("says which value is there twice, in a file and typed by hand", () => {
    const f = field("string", undefined, { unique: true });
    const rows = [0, 1].map((i) => ({ id: `row-${i}`, data: { f: "a" }, errors: [], isValid: true }));
    const expected = { code: "unique", message: "Start must be unique. Duplicate value 'a' found" };
    expect(applyUniquenessChecks(rows, [f])[1].errors).toMatchObject([expected]);
    expect(buildManualRows({ 0: { f: "a" }, 1: { f: "a" } }, [f])[1].errors).toMatchObject([expected]);
  });
});

describe("file errors with no texts from the host app", () => {
  afterEach(() => vi.unstubAllGlobals());
  const file = { name: "a.csv", type: "csv" } as const;
  const rows = (n: number) => [["A"], ...Array.from({ length: n }, () => ["x"])];

  it.each<[string, () => unknown]>([
    ["The file is empty.", () => gridToImportedData([[""]], file)],
    ["The file has column headers but no rows of data.", () => gridToImportedData([["A"]], file)],
    ["The file has 1,234 rows. The limit is 1,000.", () => gridToImportedData(rows(1234), file, 1000)],
    [
      "The file could not be read: there is a stray or unclosed quote near row 1235.",
      () => parseCSV(new File(["A,B\n" + "1,2\n".repeat(1233) + '"x"y,2\n'], "a.csv")),
    ],
    [
      "The Excel file could not be read. It may be damaged or not a real Excel file.",
      () => parseExcel(new File([new Uint8Array([0x50, 0x4b, 3, 4, 1, 2, 3])], "a.xlsx")),
    ],
    [
      "The Excel file is 1126.4 MB. The limit is 50 MB. Save it as CSV to import more.",
      () => parseExcel({ size: 1126.4 * 1024 * 1024 } as File),
    ],
  ])("%s", async (message, read) => {
    expect(await messageOf(read)).toBe(message);
  });

  it("says so when the browser cannot read the file", async () => {
    vi.stubGlobal("FileReader", class {
      onerror = () => {};
      readAsArrayBuffer() {
        this.onerror();
      }
    });
    expect(await messageOf(() => parseCSV(new File(["A"], "a.csv")))).toBe("The file could not be read.");
  });

  it("names a column without a header", () => {
    const { headers } = gridToImportedData([["A", ""], ["1", "2"]], file);
    expect(headers).toEqual(["A", "Column 2"]);
  });

  it("says so when an Excel file has a password", async () => {
    const cfb = XLSX.CFB.utils.cfb_new();
    XLSX.CFB.utils.cfb_add(cfb, "/EncryptionInfo", new Uint8Array([4, 0, 4, 0, 0x40, 0, 0, 0]));
    XLSX.CFB.utils.cfb_add(cfb, "/EncryptedPackage", new Uint8Array(8));
    const file = new File([new Uint8Array(XLSX.CFB.write(cfb, { type: "array" }) as number[])], "a.xlsx");
    expect(await messageOf(() => parseExcel(file))).toBe(
      "The Excel file is protected with a password. Remove the password and try again."
    );
  });
});
