import {
  ImportedData,
  FieldConfig,
  ValidationRule,
  ValidationError,
  DataRow,
  FieldMapping,
  PipelineMappings,
  SheetConfig,
  TransformRegistry,
  ValidationRegistry,
  ValidationCode,
} from "../types";
import {
  DEFAULT_DATE_FORMAT,
  formatDate,
  inferDateOrder,
  parseBoolean,
  parseDateInFormat,
  parseFlexibleDate,
  parseNumber,
} from "./coerce";
import type { DateOrder } from "./coerce";
import { ENGLISH, TRANSFORM_EXAMPLES, TRANSFORM_LABELS } from "../texts";
import type { Language } from "../texts";

export { formatDate, parseFlexibleDate } from "./coerce";
export { TRANSFORM_EXAMPLES, TRANSFORM_LABELS } from "../texts";

const hasOwn = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);

export const isBlank = (v: unknown): boolean =>
  v === null || v === undefined || (typeof v === "string" && v.trim() === "");

const labelOf = (field: FieldConfig): string => field.label || field.key;

// Backend-compatible defaults and helpers (CSV/XLSX lightweight parity)
export const defaultTransforms: TransformRegistry = {
  toLowerCase: (v) => (v == null ? v : String(v).toLowerCase()),
  toUpperCase: (v) => (v == null ? v : String(v).toUpperCase()),
  capitalize: (v) => {
    if (v == null) return v;
    // Letters after a space, hyphen or a one-letter prefix (O'Brien, D'Souza),
    // but not after an apostrophe inside a word (it's) or an accent (jérôme).
    return String(v)
      .toLowerCase()
      .replace(/(^|[^\p{L}\p{N}\p{M}'’])(\p{L}['’])?(\p{L})/gu, (_, before, prefix, letter) =>
        before + (prefix ?? "").toUpperCase() + letter.toUpperCase()
      );
  },
  trim: (v) => (v == null ? v : String(v).trim()),
  toNumber: (v) => (isBlank(v) ? null : parseNumber(v) ?? v),
  formatPhoneNumber: (v) =>
    v == null ? v : String(v).replace(/[^0-9]/g, ""),
  formatEmail: (v) => (v == null ? v : String(v).trim().toLowerCase()),
};

export function transformLabel(key: string): string {
  return TRANSFORM_LABELS[key] ?? key;
}

export function transformExample(key: string): string | undefined {
  return TRANSFORM_EXAMPLES[key];
}

export const applyNamedTransform = (
  value: unknown,
  transformName?: string | null,
  registry?: TransformRegistry
): unknown => {
  if (!transformName) return value;
  const fn = registry && hasOwn(registry, transformName) ? registry[transformName] : undefined;
  try {
    return fn ? fn(value) : value;
  } catch {
    return value;
  }
};

export const mappingStateToFieldMappings = (
  mapping: Record<string, string | null>
): FieldMapping[] =>
  Object.entries(mapping)
    .filter(([, target]) => !!target)
    .map(([source, target]) => ({ source, target: target as string }));

export const fieldMappingsToMappingState = (
  fieldMappings: FieldMapping[]
): Record<string, string | null> => {
  const out: Record<string, string | null> = {};
  for (const m of fieldMappings) out[m.source] = m.target || null;
  return out;
};

/**
 * Required target fields that no source column is mapped to, in schema order.
 * Shared by the mapping step (inline notice) and the Continue gate.
 */
export const getUnmappedRequiredFields = (
  fields: FieldConfig[],
  fieldMappings: FieldMapping[] | undefined
): FieldConfig[] => {
  const mapped = new Set<string>();
  for (const m of fieldMappings || []) if (m.target) mapped.add(m.target);
  return fields.filter((f) => f.required && !mapped.has(f.key));
};

/** Row-level error text for a required field the file has no column for. */
export const unmappedRequiredMessage = (field: FieldConfig, { say }: Language = ENGLISH): string =>
  say("ruleNoColumn", { label: labelOf(field) });

export const validatePipelineConfig = (
  fields: FieldConfig[],
  pipeline: PipelineMappings,
  availableTransforms: string[] = Object.keys(defaultTransforms)
): string[] => {
  const errors: string[] = [];
  const required = new Set(fields.filter((f) => f.required).map((f) => f.key));
  const mappedTargets = new Set<string>();
  for (const m of pipeline.fieldMappings || []) {
    if (m.target) mappedTargets.add(m.target);
    if (m.transform && !availableTransforms.includes(m.transform)) {
      errors.push(
        `Transform '${m.transform}' referenced by mapping ${m.source} -> ${m.target} is not available`
      );
    }
  }
  for (const key of required) {
    if (!mappedTargets.has(key))
      errors.push(`Missing mapping for required field '${key}'`);
  }
  return errors;
};

export const processImportedDataWithMappings = (
  importedData: ImportedData,
  fields: FieldConfig[],
  pipeline: PipelineMappings,
  registry: TransformRegistry = defaultTransforms,
  validationRegistry?: ValidationRegistry,
  globals?: ProcessingContext
): DataRow[] => {
  const rows = processRowBatch(
    importedData.rows,
    0,
    fields,
    pipeline,
    {},
    registry,
    validationRegistry,
    importedData.fileType,
    withInferredDateOrders(globals, importedData.rows, fields, pipeline)
  );

  return applyUniquenessChecks(rows, fields, globals?.language);
};


// Validation utilities

const failsType = (value: unknown, field: FieldConfig, dateFormat: string, { say }: Language): string | null => {
  const label = labelOf(field);
  switch (field.type) {
    case "number":
      return parseNumber(value) === null ? say("ruleNumber", { label }) : null;
    case "email":
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value).trim())
        ? null
        : say("ruleEmail", { label });
    case "date":
      return readDate(value, dateFormat) === null ? say("ruleDate", { label }) : null;
    case "boolean":
      return parseBoolean(value) === null ? say("ruleBoolean", { label }) : null;
    case "phone": {
      const digits = String(value).replace(/[^0-9]/g, "");
      return digits.length < 7 || digits.length > 15 ? say("rulePhone", { label }) : null;
    }
    case "enum": {
      if (!field.enum?.length) return null;
      const s = String(value).trim().toLowerCase();
      return field.enum.some((e) => e.toLowerCase() === s)
        ? null
        : say("ruleEnum", { label, values: field.enum.join(say("separator")) });
    }
    default:
      return null;
  }
};

/** Processed dates are already in the output format, so that reading is tried first. */
const readDate = (value: unknown, dateFormat: string): Date | null =>
  (typeof value === "string" ? parseDateInFormat(value, dateFormat) : null) ?? parseFlexibleDate(value);

export const validateFieldWithRegistry = (
  value: unknown,
  field: FieldConfig,
  rowIndex: number,
  rowData: Record<string, unknown> = {},
  registry?: ValidationRegistry,
  globals?: ProcessingContext
): ValidationError[] => {
  const errors: ValidationError[] = [];
  const dateFormat = getDateOutputFormat(field.format, globals?.dateOutputFormat);
  const language = globals?.language ?? ENGLISH;
  const { say } = language;
  const label = labelOf(field);
  const add = (message: string, code: ValidationCode) =>
    errors.push({ row: rowIndex, field: field.key, message, severity: "error", code });

  const blank = isBlank(value);
  if (blank && field.required) {
    add(say("ruleRequired", { label }), "required");
    return errors;
  }

  if (!blank) {
    const typeError = failsType(value, field, dateFormat, language);
    if (typeError) {
      add(typeError, field.type === "enum" ? "enum" : "type");
      return errors; // Rules on a value of the wrong type only add noise.
    }
  }

  for (const rule of field.validations ?? []) {
    if (rule.type === "custom") {
      const fn = registry && rule.name && hasOwn(registry, rule.name) ? registry[rule.name] : undefined;
      if (typeof fn !== "function") continue;
      const fallback = () => rule.message || say("ruleCustom", { label });
      try {
        const res = fn(value, field, rowIndex, rowData, rule.args);
        if (res === false) add(fallback(), "custom");
        else if (typeof res === "string") add(res || fallback(), "custom");
        else if (res && typeof res === "object") {
          errors.push({
            row: res.row ?? rowIndex,
            field: res.field ?? field.key,
            message: res.message || fallback(),
            severity: res.severity || "error",
            code: "custom",
          });
        }
      } catch {
        add(rule.message || say("ruleCustomFailed", { label }), "custom");
      }
      continue;
    }
    if (blank) continue;
    const message = validateRule(value, rule, field, dateFormat, language);
    if (message) add(message, rule.type);
  }

  return errors;
};

/** Validates a finished row, so rules that look at other fields see all of them. */
export const validateRow = (
  data: Record<string, unknown>,
  fields: FieldConfig[],
  rowIndex: number,
  mappedKeys: ReadonlySet<string> | null,
  registry?: ValidationRegistry,
  globals?: ProcessingContext
): ValidationError[] => {
  const errors: ValidationError[] = [];
  for (const field of fields) {
    if (mappedKeys && !mappedKeys.has(field.key) && isBlank(data[field.key])) {
      if (field.required) {
        errors.push({
          row: rowIndex,
          field: field.key,
          message: unmappedRequiredMessage(field, globals?.language),
          severity: "error",
          code: "unmapped",
        });
      }
      continue;
    }
    const found = validateFieldWithRegistry(data[field.key], field, rowIndex, data, registry, globals);
    for (const e of found) errors.push(e);
  }
  return errors;
};

export const hasBlockingError = (errors: ValidationError[]): boolean =>
  errors.some((e) => e.severity === "error");

const REGEX_CACHE_MAX = 200;
const regexCache = new Map<string, RegExp>();
function getCachedRegex(pattern: string): RegExp {
  let re = regexCache.get(pattern);
  if (!re) {
    re = new RegExp(pattern);
    if (regexCache.size >= REGEX_CACHE_MAX) {
      const oldest = regexCache.keys().next().value;
      if (oldest !== undefined) regexCache.delete(oldest);
    }
    regexCache.set(pattern, re);
  }
  return re;
}

const isTextType = (t: FieldConfig["type"]): boolean =>
  t === "string" || t === "email" || t === "phone";

/** Returns the error message, or null when the value passes. */
const validateRule = (
  value: unknown,
  rule: ValidationRule,
  field: FieldConfig,
  dateFormat: string,
  { say }: Language
): string | null => {
  if (rule.value == null) return null;
  const label = labelOf(field);

  if (rule.type === "regex") {
    try {
      return getCachedRegex(String(rule.value)).test(String(value))
        ? null
        : rule.message || say("ruleRegex", { label });
    } catch {
      return say("ruleRegexInvalid", { pattern: String(rule.value) });
    }
  }

  const isMin = rule.type === "min";
  const places = { label, limit: String(rule.value) };
  let actual: number | undefined;
  let limit: number | undefined;
  let fallback = () => say(isMin ? "ruleMin" : "ruleMax", places);
  if (field.type === "number") {
    actual = parseNumber(value) ?? undefined;
    limit = Number(rule.value);
  } else if (field.type === "date") {
    actual = readDate(value, dateFormat)?.getTime();
    limit = parseFlexibleDate(rule.value)?.getTime();
    fallback = () => say(isMin ? "ruleMinDate" : "ruleMaxDate", places);
  } else if (isTextType(field.type)) {
    actual = String(value).length;
    limit = Number(rule.value);
    fallback = () => say(isMin ? "ruleMinLength" : "ruleMaxLength", places);
  }
  if (actual === undefined || limit === undefined || Number.isNaN(limit)) return null;
  const ok = isMin ? actual >= limit : actual <= limit;
  return ok ? null : rule.message || fallback();
};

// Data transformation utilities

/** Settings that apply to a whole processing run. */
export interface ProcessingContext {
  dateOutputFormat?: string;
  /** Order for ambiguous dates when the column does not settle it. */
  dateInputOrder?: DateOrder;
  /** Order worked out per source column. */
  dateOrders?: Record<string, DateOrder>;
  /** Fixes the user made in the review step: field key -> value -> allowed value. */
  valueMappings?: Record<string, Record<string, string>>;
  /** The texts of the messages. Default English. */
  language?: Language;
}

export function getDateOutputFormat(format?: unknown, fallback?: string): string {
  if (format && typeof format === "object" && "output" in (format as object)) {
    const v = (format as { output?: unknown }).output;
    if (typeof v === "string" && v) return v;
  }
  return fallback || DEFAULT_DATE_FORMAT;
}

function getNumberDigits(format?: unknown): number | undefined {
  if (format && typeof format === "object" && "digits" in (format as object)) {
    const v = (format as { digits?: unknown }).digits;
    if (typeof v === "number" && v >= 0 && v <= 20) return v;
  }
  return undefined;
}

/**
 * Works out, per mapped date column, whether 03/04/2024 is day or month first.
 * An explicit `dateInputOrder` always wins over what the column suggests.
 */
export const withInferredDateOrders = (
  globals: ProcessingContext | undefined,
  rows: Record<string, unknown>[],
  fields: FieldConfig[],
  pipeline: PipelineMappings | undefined
): ProcessingContext => {
  if (globals?.dateInputOrder) return globals;
  const dateKeys = new Set(fields.filter((f) => f.type === "date").map((f) => f.key));
  const dateOrders: Record<string, DateOrder> = {};
  for (const m of pipeline?.fieldMappings ?? []) {
    if (!dateKeys.has(m.target)) continue;
    const order = inferDateOrder(columnValues(rows, m.source));
    if (order) dateOrders[m.source] = order;
  }
  return { ...globals, dateOrders };
};

function* columnValues(rows: Record<string, unknown>[], source: string): Iterable<unknown> {
  for (const r of rows) yield r[source];
}

/**
 * Converts a cell to the type of its field. Blank cells become null. A value
 * that cannot be converted is returned unchanged so validation reports it and
 * the user sees what was in the file.
 */
export const transformValue = (
  value: unknown,
  fieldType: string,
  sourceFileType?: string,
  field?: { format?: unknown; enum?: string[] },
  globals?: ProcessingContext,
  dateOrder?: DateOrder
): unknown => {
  if (isBlank(value)) return null;

  switch (fieldType) {
    case "string":
    case "email":
      return String(value).trim();
    case "enum": {
      const s = String(value).trim();
      return field?.enum?.find((e) => e.toLowerCase() === s.toLowerCase()) ?? s;
    }
    case "number": {
      const num = parseNumber(value);
      if (num === null) return value;
      const digits = getNumberDigits(field?.format);
      return digits == null ? num : Number(num.toFixed(digits));
    }
    case "boolean":
      return parseBoolean(value) ?? value;
    case "phone": {
      const s = String(value).trim();
      return /\d/.test(s) ? s.replace(/[^0-9+\-() ]/g, "").trim() : s;
    }
    case "date": {
      const parsed = parseFlexibleDate(value, sourceFileType, dateOrder ?? globals?.dateInputOrder);
      return parsed ? formatDate(parsed, getDateOutputFormat(field?.format, globals?.dateOutputFormat)) : value;
    }
    default:
      return value;
  }
};

/**
 * Converts what the user typed into a review cell. Dates are read in the
 * format the grid shows them in, so editing 03/04/2024 never swaps the parts.
 * Any other notation is read in `dateOrder`, the order of the field's column.
 */
export const coerceEditedValue = (
  value: unknown,
  field: FieldConfig,
  globals?: ProcessingContext,
  dateOrder?: DateOrder
): unknown => {
  if (field.type === "date" && typeof value === "string") {
    const format = getDateOutputFormat(field.format, globals?.dateOutputFormat);
    const shown = parseDateInFormat(value, format);
    if (shown) return formatDate(shown, format);
  }
  return transformValue(value, field.type, undefined, field, globals, dateOrder);
};

/**
 * Detect whether the bulk of a column's sample values are ALL CAPS strings,
 * a strong hint that the source data was entered in uppercase and would
 * benefit from a default `capitalize` transform.
 */
export function detectAllCapsField(samples: unknown[]): boolean {
  let total = 0;
  let caps = 0;
  for (const s of samples) {
    if (s == null || s === "") continue;
    const str = String(s).trim();
    if (!str || !/[A-Za-z]/.test(str)) continue;
    total++;
    if (/^[A-Z][A-Z\s'.\-]*$/.test(str) && str.length > 1) caps++;
    if (total >= 50) break;
  }
  return total >= 5 && caps / total >= 0.7;
}

const applyValueMapping = (value: unknown, valueMappings?: Record<string, string>): unknown => {
  if (!valueMappings || value == null) return value;
  const key = String(value).trim();
  if (key === "") return value;
  if (hasOwn(valueMappings, key)) return valueMappings[key];
  const lower = key.toLowerCase();
  for (const k of Object.keys(valueMappings)) {
    if (k.toLowerCase() === lower) return valueMappings[k];
  }
  return value;
};

/**
 * Process a batch of raw rows into DataRow[] using the given pipeline/mapping.
 * Every row has a key for every field; blank and unmapped fields are null.
 */
export const processRowBatch = (
  rows: Record<string, unknown>[],
  startIndex: number,
  fields: FieldConfig[],
  pipeline: PipelineMappings | undefined,
  mappingState: Record<string, string | null>,
  registry: TransformRegistry = defaultTransforms,
  validationRegistry?: ValidationRegistry,
  sourceFileType?: string,
  globals?: ProcessingContext
): DataRow[] => {
  const fieldByKey = new Map<string, FieldConfig>();
  for (const f of fields) fieldByKey.set(f.key, f);

  const mappings = (pipeline ? pipeline.fieldMappings ?? [] : mappingStateToFieldMappings(mappingState)).filter(
    (m) => m.target && fieldByKey.has(m.target)
  );

  return rows.map((row, offset) => {
    const index = startIndex + offset;
    const data: Record<string, unknown> = {};
    for (const f of fields) data[f.key] = null;
    const mappedKeys = new Set<string>();

    for (const { source, target, transform, valueMappings } of mappings) {
      if (!hasOwn(row, source)) continue;
      const field = fieldByKey.get(target)!;
      mappedKeys.add(target);
      let v = applyValueMapping(row[source], valueMappings);
      v = applyNamedTransform(v, transform === undefined ? field.defaultTransform : transform, registry);
      v = transformValue(v, field.type, sourceFileType, field, globals, globals?.dateOrders?.[source]);
      data[target] = applyValueMapping(v, globals?.valueMappings?.[target]);
    }

    const errors = validateRow(data, fields, index, mappedKeys, validationRegistry, globals);
    return { id: `row-${index}`, data, errors, isValid: !hasBlockingError(errors) };
  });
};

/** Index of the row in the imported data. Stays the same when other rows are deleted. */
export const sourceRowIndex = (row: DataRow, fallback: number): number => {
  const m = /(\d+)$/.exec(row.id);
  return m ? Number(m[1]) : fallback;
};

/**
 * Apply uniqueness checks across all processed rows.
 * Returns a new array with errors appended to duplicate rows.
 */
export const applyUniquenessChecks = (
  rows: DataRow[],
  fields: FieldConfig[],
  { say }: Language = ENGLISH
): DataRow[] => {
  const uniqueFields = fields.filter((f) => f.unique);
  if (uniqueFields.length === 0) return rows;

  const result = rows.slice();

  for (const f of uniqueFields) {
    const seen = new Map<string, number>();
    const flagged = new Set<number>();

    for (let idx = 0; idx < result.length; idx++) {
      const val = result[idx].data[f.key];
      if (isBlank(val)) continue;
      const key = String(val);
      if (seen.has(key)) {
        const first = seen.get(key)!;
        const addError = (rowIdx: number) => {
          if (flagged.has(rowIdx)) return;
          flagged.add(rowIdx);
          const error: ValidationError = {
            row: sourceRowIndex(result[rowIdx], rowIdx),
            field: f.key,
            message: say("ruleUnique", { label: labelOf(f), value: key }),
            severity: "error",
            code: "unique",
          };
          result[rowIdx] = {
            ...result[rowIdx],
            errors: [...result[rowIdx].errors, error],
            isValid: false,
          };
        };
        addError(first);
        addError(idx);
      } else {
        seen.set(key, idx);
      }
    }
  }

  return result;
};

// Auto-mapping utilities

const calculateSimilarity = (str1: string, str2: string): number => {
  if (str1 === str2) return 1;
  const maxLength = Math.max(str1.length, str2.length);
  if (maxLength === 0) return 1;

  const prevRow = new Uint16Array(str1.length + 1);
  const currRow = new Uint16Array(str1.length + 1);
  for (let i = 0; i <= str1.length; i++) prevRow[i] = i;

  for (let j = 1; j <= str2.length; j++) {
    currRow[0] = j;
    for (let i = 1; i <= str1.length; i++) {
      const cost = str1[i - 1] === str2[j - 1] ? 0 : 1;
      currRow[i] = Math.min(
        currRow[i - 1] + 1,
        prevRow[i] + 1,
        prevRow[i - 1] + cost
      );
    }
    prevRow.set(currRow);
  }

  return 1 - prevRow[str1.length] / maxLength;
};

const normalizeName = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** Every name a header is compared with: the label, the key and `alternativeNames`. */
export const namesOf = (field: FieldConfig): string[] => {
  const others = (field.alternativeNames ?? []).map((n) => n.trim()).filter(Boolean);
  return [...new Set([labelOf(field), field.key, ...others])];
};

/**
 * Names with the same identity are an exact match: First name, first_name and
 * FirstName. A name with no letter or digit, such as "#", stands for itself.
 */
export const nameIdentity = (name: string): string => normalizeName(name) || name.trim().toLowerCase();

/** Every name that a column of this sheet can have in a file: the names of the fields and the sources of the saved mapping. */
export const columnNamesOf = ({ fields, pipelineMappings }: SheetConfig): string[] => [
  ...fields.flatMap(namesOf),
  ...(pipelineMappings?.fieldMappings ?? []).map((m) => m.source ?? ""),
];

interface HeaderCandidates {
  header: string;
  candidates: { key: string; confidence: number; own: boolean }[];
  best: number;
}

function createHeaderMatcher(fields: FieldConfig[], threshold: number, ownHeaders?: Map<string, string>) {
  const targets = fields.map((f) => {
    const names = namesOf(f).map((n) => ({ raw: n.toLowerCase(), norm: normalizeName(n) }));
    return { key: f.key, own: ownHeaders?.get(f.key), names };
  });
  return (header: string): HeaderCandidates => {
    const raw = header.trim().toLowerCase();
    const norm = normalizeName(header);
    if (!raw) return { header, candidates: [], best: 0 };
    const candidates = targets
      .map((t) => {
        const own = t.own === header;
        let confidence = own ? 1 : 0;
        for (const n of t.names) {
          // First name, first_name and FirstName are the same name.
          const c = norm && norm === n.norm
            ? 1
            : Math.max(calculateSimilarity(raw, n.raw), norm ? calculateSimilarity(norm, n.norm) : 0);
          if (c > confidence) confidence = c;
        }
        return { key: t.key, confidence, own };
      })
      .filter((c) => c.confidence > threshold || c.confidence === 1)
      .sort((x, y) => y.confidence - x.confidence || Number(y.own) - Number(x.own));
    return { header, candidates, best: candidates[0]?.confidence ?? 0 };
  };
}

/** Best matches pick first; no field is ever assigned twice. */
function assignTargets(items: HeaderCandidates[]): Record<string, string | null> {
  const used = new Set<string>();
  const mapping: Record<string, string | null> = {};
  for (const item of [...items].sort((x, y) => y.best - x.best)) {
    const pick = item.candidates.find((c) => !used.has(c.key));
    mapping[item.header] = pick ? pick.key : null;
    if (pick) used.add(pick.key);
  }
  return mapping;
}

export const generateAutoMapping = (
  importedHeaders: string[],
  fields: FieldConfig[],
  confidenceThreshold: number = 0.7
): Record<string, string | null> =>
  assignTargets(importedHeaders.map(createHeaderMatcher(fields, confidenceThreshold)));

const AUTO_MAP_YIELD_THRESHOLD = 80 * 80;

/** Same result as generateAutoMapping, but lets the browser breathe on very wide files. */
export const generateAutoMappingAsync = (
  importedHeaders: string[],
  fields: FieldConfig[],
  confidenceThreshold: number = 0.7
): Promise<Record<string, string | null>> => matchHeaders(importedHeaders, fields, confidenceThreshold);

/**
 * The automatic match of the importer. `ownHeaders` has the header that each
 * field gets in a file that the importer writes, by field key: such a column
 * goes back to that field, also when another field has the same name.
 */
export const matchHeaders = async (
  importedHeaders: string[],
  fields: FieldConfig[],
  confidenceThreshold: number = 0.7,
  ownHeaders?: Map<string, string>
): Promise<Record<string, string | null>> => {
  const names = fields.reduce((n, f) => n + 1 + (f.alternativeNames?.length ?? 0), 0);
  const match = createHeaderMatcher(fields, confidenceThreshold, ownHeaders);
  if (importedHeaders.length * names < AUTO_MAP_YIELD_THRESHOLD) return assignTargets(importedHeaders.map(match));
  const items: HeaderCandidates[] = [];
  for (let i = 0; i < importedHeaders.length; i++) {
    items.push(match(importedHeaders[i]));
    if (i % 50 === 49) await new Promise<void>((r) => setTimeout(r, 0));
  }
  return assignTargets(items);
};

// ─────────────────────────────────────────────────────────────────────
// AI column mapping (aiColumnSuggestEndpoint) helpers
// ─────────────────────────────────────────────────────────────────────

export interface AiColumnSuggestion {
  source: string;
  target: string | null;
  confidence: number;
}

/** Minimum confidence for an AI reply (target or explicit null) to override the local match. */
export const AI_COLUMN_CONFIDENCE_THRESHOLD = 0.6;

/**
 * First `max` distinct, non-empty, trimmed values per header (each cut to
 * `maxLen` chars). Sent to the AI endpoint so it can tell a date of birth from
 * a hire date or a code from a name.
 */
export const collectHeaderSamples = (
  headers: string[],
  rows: Record<string, unknown>[],
  max: number = 3,
  maxLen: number = 60
): Record<string, string[]> => {
  const out: Record<string, string[]> = {};
  for (const header of headers) {
    const seen = new Set<string>();
    const values: string[] = [];
    for (let i = 0; i < rows.length && values.length < max; i++) {
      const raw = rows[i]?.[header];
      if (raw === null || raw === undefined) continue;
      const v = String(raw).trim().slice(0, maxLen);
      if (!v || seen.has(v)) continue;
      seen.add(v);
      values.push(v);
    }
    out[header] = values;
  }
  return out;
};

/**
 * Build the final column mapping from the local fuzzy result and the AI reply.
 * The AI is authoritative when confident (>= threshold): it can add a target,
 * replace a wrong local match, or (target null) remove one. Below the
 * threshold, or for headers the AI did not mention, the local match is kept
 * as long as its target is still free. No target is ever assigned twice.
 * Columns the user mapped by hand keep their mapping whatever the AI says.
 */
export const applyAiColumnMappings = (
  headers: string[],
  localMapping: Record<string, string | null>,
  suggestions: AiColumnSuggestion[],
  fieldKeys: Set<string>,
  threshold: number = AI_COLUMN_CONFIDENCE_THRESHOLD,
  userEdited: ReadonlySet<string> = new Set()
): Record<string, string | null> => {
  const bySource = new Map<string, AiColumnSuggestion>();
  for (const s of suggestions) {
    if (!s || typeof s.source !== "string" || bySource.has(s.source)) continue;
    bySource.set(s.source, s);
  }

  const used = new Set<string>();
  const result: Record<string, string | null> = {};
  const fallback: string[] = [];

  for (const header of headers) {
    if (!userEdited.has(header)) continue;
    result[header] = localMapping[header] ?? null;
    if (result[header]) used.add(result[header]);
  }

  // Pass 1: confident AI decisions win and reserve their targets.
  for (const header of headers) {
    if (userEdited.has(header)) continue;
    const ai = bySource.get(header);
    const conf = ai && typeof ai.confidence === "number" && Number.isFinite(ai.confidence) ? ai.confidence : 0;
    if (ai && conf >= threshold) {
      if (ai.target && fieldKeys.has(ai.target) && !used.has(ai.target)) {
        result[header] = ai.target;
        used.add(ai.target);
        continue;
      }
      if (ai.target === null) {
        result[header] = null;
        continue;
      }
    }
    fallback.push(header);
  }

  // Pass 2: everything else keeps its local match if the target is still free.
  for (const header of fallback) {
    const local = localMapping[header] ?? null;
    if (local && fieldKeys.has(local) && !used.has(local)) {
      result[header] = local;
      used.add(local);
    } else {
      result[header] = null;
    }
  }

  return result;
};
