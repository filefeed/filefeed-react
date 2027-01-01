import { useCallback, useMemo, useState } from "react";
import type { DataRow, FieldConfig, TransformRegistry, ValidationRegistry } from "../types";
import { applyUniquenessChecks, isBlank, processRowBatch } from "../utils/dataProcessing";
import type { ProcessingContext } from "../utils/dataProcessing";
import { parseFlexibleDate, formatDate } from "../utils/coerce";

export type RowFilter = "all" | "valid" | "invalid";

/** What the user typed, by row index and field key. */
export type ManualData = Record<number, Record<string, string>>;

/** Empty rows kept below the last filled one, so the grid never runs out. */
const SPARE_ROWS = 5;

/**
 * Runs typed rows through the same pipeline as a file: transforms, type
 * conversion, validation of every field and uniqueness.
 */
export function buildManualRows(
  data: ManualData,
  fields: FieldConfig[],
  transformRegistry?: TransformRegistry,
  validationRegistry?: ValidationRegistry,
  context?: ProcessingContext
): DataRow[] {
  const pipeline = { fieldMappings: fields.map((f) => ({ source: f.key, target: f.key })) };
  const rows = Object.keys(data)
    .map(Number)
    .filter((i) => Object.values(data[i]).some((v) => !isBlank(v)))
    .sort((a, b) => a - b)
    .map((index) => {
      const raw: Record<string, unknown> = {};
      for (const f of fields) raw[f.key] = data[index][f.key] ?? "";
      const [row] = processRowBatch(
        [raw], index, fields, pipeline, {}, transformRegistry, validationRegistry, undefined, context
      );
      return { ...row, id: `manual-row-${index}` };
    });
  return applyUniquenessChecks(rows, fields, context?.language);
}

export interface UseManualEntryReturn {
  data: ManualData;
  /** Validated rows, without the empty ones. */
  rows: DataRow[];
  counts: { all: number; valid: number; invalid: number };
  filter: RowFilter;
  setFilter: (f: RowFilter) => void;
  /** Row indexes to draw, given how many fit on screen. */
  visibleRows: (fitting: number) => number[];
  errorFor: (rowIndex: number, fieldKey: string) => string | undefined;
  change: (rowIndex: number, fieldKey: string, value: string) => void;
  /** Fills a block of cells copied from a spreadsheet. */
  paste: (rowIndex: number, fieldKey: string, text: string) => void;
  setActiveRow: (rowIndex: number | null) => void;
  reset: () => void;
}

export function useManualEntry(
  fields: FieldConfig[],
  transformRegistry?: TransformRegistry,
  validationRegistry?: ValidationRegistry,
  context?: ProcessingContext
): UseManualEntryReturn {
  const [data, setData] = useState<ManualData>({});
  const [filter, setFilter] = useState<RowFilter>("all");
  const [activeRow, setActiveRow] = useState<number | null>(null);

  const rows = useMemo(
    () => buildManualRows(data, fields, transformRegistry, validationRegistry, context),
    [data, fields, transformRegistry, validationRegistry, context]
  );

  const byIndex = useMemo(() => {
    const m = new Map<number, DataRow>();
    for (const r of rows) m.set(Number(r.id.replace("manual-row-", "")), r);
    return m;
  }, [rows]);

  const counts = useMemo(() => {
    const valid = rows.filter((r) => r.isValid).length;
    return { all: rows.length, valid, invalid: rows.length - valid };
  }, [rows]);

  const visibleRows = useCallback(
    (fitting: number) => {
      if (filter !== "all") {
        return [...byIndex].filter(([, r]) => r.isValid === (filter === "valid")).map(([i]) => i);
      }
      const last = Math.max(-1, ...Object.keys(data).map(Number));
      return Array.from({ length: Math.max(fitting, last + 1 + SPARE_ROWS) }, (_, i) => i);
    },
    [filter, byIndex, data]
  );

  const errorFor = useCallback(
    (rowIndex: number, fieldKey: string) => {
      const error = byIndex.get(rowIndex)?.errors.find((e) => e.field === fieldKey);
      if (!error) return undefined;
      // Do not complain about cells the user has not reached yet.
      if (rowIndex === activeRow && isBlank(data[rowIndex]?.[fieldKey])) return undefined;
      return error.message;
    },
    [byIndex, activeRow, data]
  );

  const change = useCallback((rowIndex: number, fieldKey: string, value: string) => {
    setData((prev) => ({ ...prev, [rowIndex]: { ...prev[rowIndex], [fieldKey]: value } }));
  }, []);

  const paste = useCallback(
    (rowIndex: number, fieldKey: string, text: string) => {
      const start = fields.findIndex((f) => f.key === fieldKey);
      const lines = text.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n");
      setData((prev) => {
        const next = { ...prev };
        lines.forEach((line, r) => {
          const target = { ...next[rowIndex + r] };
          line.split("\t").forEach((cell, c) => {
            const field = fields[start + c];
            if (!field) return;
            let value = cell.trim();
            if (field.type === "date") {
              const d = parseFlexibleDate(value, undefined, context?.dateInputOrder);
              if (d) value = formatDate(d);
            }
            if (field.type === "enum") {
              value = field.enum?.find((e) => e.toLowerCase() === value.toLowerCase()) ?? value;
            }
            target[field.key] = value;
          });
          next[rowIndex + r] = target;
        });
        return next;
      });
    },
    [fields, context?.dateInputOrder]
  );

  const reset = useCallback(() => {
    setData({});
    setFilter("all");
    setActiveRow(null);
  }, []);

  return { data, rows, counts, filter, setFilter, visibleRows, errorFor, change, paste, setActiveRow, reset };
}
