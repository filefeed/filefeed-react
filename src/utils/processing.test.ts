import { describe, it, expect } from "vitest";
import { defaultTransforms, generateAutoMapping, generateAutoMappingAsync, processImportedDataWithMappings } from "./dataProcessing";
import type { FieldConfig, FieldMapping, ValidationRegistry } from "../types";

const f = (key: string, rest: Partial<FieldConfig> = {}): FieldConfig => ({ key, label: key, type: "string", ...rest });
function run(
  fields: FieldConfig[],
  rows: Record<string, unknown>[],
  opts: { mappings?: FieldMapping[]; registry?: ValidationRegistry; globals?: Parameters<typeof processImportedDataWithMappings>[5] } = {}
) {
  const fieldMappings = opts.mappings ?? fields.map((x) => ({ source: x.key, target: x.key }));
  return processImportedDataWithMappings(
    { headers: Object.keys(rows[0]), rows, fileType: "csv" }, fields, { fieldMappings }, defaultTransforms, opts.registry, opts.globals
  );
}
const messages = (r: { errors: { message: string }[] }) => r.errors.map((e) => e.message);

describe("row processing", () => {
  it("reports a boolean it cannot read instead of turning it into false", () => {
    const [row] = run([f("active", { type: "boolean" })], [{ active: "maybe" }]);
    expect(row.data.active).toBe("maybe");
    expect(messages(row)).toEqual(["active must be true or false"]);
  });

  it("returns typed values and null for blanks", () => {
    const fields = [f("n", { type: "number" }), f("b", { type: "boolean" }), f("d", { type: "date" }), f("s")];
    const [full, blank] = run(fields, [{ n: "1,200.50", b: "Yes", d: "15 Jan 2024", s: " x " }, { n: " ", b: "", d: "", s: "" }]);
    expect(full.data).toEqual({ n: 1200.5, b: true, d: "2024-01-15", s: "x" });
    expect(blank.data).toEqual({ n: null, b: null, d: null, s: null });
    expect(blank.isValid).toBe(true);
  });

  it("rounds numbers to the configured digits and keeps them numbers", () => {
    expect(run([f("n", { type: "number", format: { digits: 2 } })], [{ n: "3.14159" }])[0].data.n).toBe(3.14);
  });

  it("reads a month-first column consistently", () => {
    const rows = [{ d: "01/02/2024" }, { d: "12/25/2024" }];
    expect(run([f("d", { type: "date" })], rows).map((r) => r.data.d)).toEqual(["2024-01-02", "2024-12-25"]);
    expect(run([f("d", { type: "date" })], [rows[0]], { globals: { dateInputOrder: "mdy" } })[0].data.d).toBe("2024-01-02");
  });

  it("checks date limits in any output format", () => {
    const field = f("d", { type: "date", validations: [{ type: "min", value: "2024-01-01" }, { type: "max", value: "2024-12-31" }] });
    for (const dateOutputFormat of ["yyyy-MM-dd", "dd/MM/yyyy", "MM/dd/yyyy"]) {
      const rows = run([field], [{ d: "2023-12-05" }, { d: "2024-05-06" }, { d: "2025-01-02" }], { globals: { dateOutputFormat } });
      expect(rows.map((r) => r.isValid)).toEqual([false, true, false]);
      expect(messages(rows[0])).toEqual(["d must be on or after 2024-01-01"]);
    }
  });

  it("does not apply min, max or regex to blank optional values", () => {
    const fields = [
      f("n", { type: "number", validations: [{ type: "min", value: 18 }] }),
      f("s", { validations: [{ type: "min", value: 3 }, { type: "regex", value: "^A" }] }),
    ];
    expect(run(fields, [{ n: "", s: "" }])[0].isValid).toBe(true);
    expect(messages(run(fields, [{ n: "5", s: "B" }])[0])).toEqual([
      "n must be at least 18", "s must be at least 3 characters", "s is not in the expected format",
    ]);
  });

  it("gives custom rules the whole finished row, whatever the column order", () => {
    const registry: ValidationRegistry = {
      afterStart: (end, _f, _i, row) => String(end) > String(row.start) || "End must be after start",
    };
    const fields = [f("end", { type: "date", validations: [{ type: "custom", name: "afterStart" }] }), f("start", { type: "date" })];
    const rows = run(fields, [{ end: "2024-01-01", start: "2024-02-01" }, { end: "2024-03-01", start: "2024-02-01" }], { registry });
    expect(rows.map(messages)).toEqual([["End must be after start"], []]);
  });

  it("does not count warnings as invalid", () => {
    const registry: ValidationRegistry = { warn: (_v, field, row) => ({ row, field: field.key, message: "odd", severity: "warning" }) };
    const [row] = run([f("a", { validations: [{ type: "custom", name: "warn" }] })], [{ a: "x" }], { registry });
    expect(row).toMatchObject({ isValid: true, errors: [{ severity: "warning" }] });
  });

  it("does not mistake words such as constructor for registered names", () => {
    const [row] = run([f("a", { type: "enum", enum: ["x"] })], [{ a: "constructor" }], {
      mappings: [{ source: "a", target: "a", transform: "toString", valueMappings: { y: "x" } }],
    });
    expect(row.data.a).toBe("constructor");
  });

  it("applies the default transform unless the user chose none", () => {
    const fields = [f("a", { defaultTransform: "toUpperCase" })];
    expect(run(fields, [{ a: "x" }])[0].data.a).toBe("X");
    expect(run(fields, [{ a: "x" }], { mappings: [{ source: "a", target: "a", transform: null }] })[0].data.a).toBe("x");
  });

  it("keeps the original text when a phone or number cannot be read", () => {
    const [row] = run([f("p", { type: "phone" }), f("n", { type: "number", defaultTransform: "toNumber" })], [{ p: "call me", n: "abc" }]);
    expect(row.data).toEqual({ p: "call me", n: "abc" });
    expect(row.errors).toHaveLength(2);
  });
});

describe("capitalize", () => {
  it.each([["JÉRÔME O'BRIEN-SMITH", "Jérôme O'Brien-Smith"], ["it's  ANN", "It's  Ann"], ["d’souza", "D’Souza"], ["čačak", "Čačak"]])(
    "%s", (a, b) => expect(defaultTransforms.capitalize(a)).toBe(b)
  );
});

describe("automatic mapping", () => {
  const fields = [f("firstName", { label: "First Name" }), f("lastName", { label: "Last Name" }), f("email", { label: "Email" })];
  it("matches the same name in other notations", () => {
    expect(generateAutoMapping(["LAST_NAME", "first-name", "E-mail", "Notes"], fields)).toEqual({
      LAST_NAME: "lastName", "first-name": "firstName", "E-mail": "email", Notes: null,
    });
  });
  it("works for headers in other alphabets", () => {
    const uni = [f("a", { label: "Име" }), f("b", { label: "氏名" })];
    expect(generateAutoMapping(["Име", "氏名", "电话"], uni)).toEqual({ Име: "a", 氏名: "b", 电话: null });
  });
  it("gives the same result on very wide files", async () => {
    const many = Array.from({ length: 120 }, (_, i) => f(`field_${i}_${"abcdefghij"[i % 10].repeat(6)}`));
    const headers = many.map((x) => x.key.toUpperCase());
    expect(await generateAutoMappingAsync(headers, many)).toEqual(generateAutoMapping(headers, many));
  });
});
