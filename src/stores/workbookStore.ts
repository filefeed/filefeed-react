import { createStore } from "zustand/vanilla";
import type { StoreApi } from "zustand/vanilla";
import type {
  WorkbookState,
  CreateWorkbookConfig,
  ImportedData,
  MappingState,
  DataRow,
  ValidationError,
  FieldMapping,
  FieldConfig,
  SheetConfig,
} from "../types";
import {
  matchHeaders,
  processRowBatch,
  applyUniquenessChecks,
  mappingStateToFieldMappings,
  fieldMappingsToMappingState,
  defaultTransforms,
  validateRow,
  hasBlockingError,
  coerceEditedValue,
  sourceRowIndex,
  withInferredDateOrders,
  nameIdentity,
  namesOf,
} from "../utils/dataProcessing";
import type { ProcessingContext } from "../utils/dataProcessing";
import type { DateOrder } from "../utils/coerce";
import { cellText, createRowReplacer } from "../utils/findReplace";
import type { FindReplaceRequest, RowReplacer } from "../utils/findReplace";
import { fileColumns } from "../utils/csvFile";
import { errorsHeader } from "../utils/errorsFile";
import { PROCESSING } from "../constants";
import { ENGLISH } from "../texts";
import type { Language } from "../texts";

interface WorkbookActions {
  setConfig: (config: CreateWorkbookConfig) => void;
  /** Swaps the functions without touching the data or the mapping. */
  setRegistries: (config: CreateWorkbookConfig) => void;
  /** Messages that are on the rows already stay as they are until the row is checked again. */
  setLanguage: (language: Language) => void;

  setImportedData: (data: ImportedData) => void;
  clearImportedData: () => void;

  setMapping: (mapping: MappingState) => void;
  setMappingBatch: (mapping: MappingState) => void;
  updateMapping: (sourceColumn: string, targetField: string | null) => void;
  setFieldMappings: (fieldMappings: FieldMapping[]) => void;
  bulkApplyValueMappings: (perFieldMappings: Record<string, Record<string, string>>) => void;

  /** Resolves to false when the run was cancelled or there was nothing to do. */
  processDataChunked: () => Promise<boolean>;
  processOnContinue: () => Promise<boolean>;
  cancelProcessing: () => void;
  setProcessedRows: (rows: DataRow[]) => void;
  updateRowData: (rowId: string, fieldKey: string, value: unknown) => void;
  /** Changes every matching cell in one pass. Returns how many cells changed. */
  replaceInRows: (request: FindReplaceRequest) => number;
  deleteRow: (rowId: string) => void;
  deleteInvalidRows: () => void;

  setLoading: (loading: boolean) => void;
  setAiMappingPending: (pending: boolean) => void;

  reset: () => void;
}

interface WorkbookInternals {
  /** Day or month first per date field, as found in its column when the file was processed. */
  dateOrders: Record<string, DateOrder>;
  /** The texts of the messages that are made here. */
  language: Language;
  /** The last change of the mapping of the open file, by the user or the AI, left no column with a field. */
  mappingCleared: boolean;
}

export type WorkbookStore = WorkbookState & WorkbookInternals & WorkbookActions;

const initialState: WorkbookState & WorkbookInternals = {
  config: {
    name: "",
    sheets: [],
  },
  currentSheet: "",
  importedData: null,
  mappingState: {},
  processedData: [],
  validationErrors: [],
  isLoading: false,
  aiMappingPending: false,
  processingProgress: 0,
  pipelineMappings: undefined,
  transformRegistry: defaultTransforms,
  validationRegistry: undefined,
  valueMappings: {},
  dateOrders: {},
  language: ENGLISH,
  mappingCleared: false,
};

function getCurrentSheetConfig(state: WorkbookState): SheetConfig | undefined {
  return state.config.sheets.find((s) => s.slug === state.currentSheet);
}

function extractValidationErrors(rows: DataRow[]): ValidationError[] {
  const out: ValidationError[] = [];
  for (const r of rows) for (const e of r.errors) out.push(e);
  return out;
}

function processingContext(state: WorkbookStore): ProcessingContext {
  const p = state.config.processing;
  return {
    dateOutputFormat: p?.dateOutputFormat,
    dateInputOrder: p?.dateInputOrder,
    valueMappings: state.valueMappings,
    language: state.language,
  };
}

function mappedKeysOf(state: WorkbookState): Set<string> {
  const mappings =
    state.pipelineMappings?.fieldMappings ?? mappingStateToFieldMappings(state.mappingState);
  return new Set(mappings.map((m) => m.target).filter(Boolean));
}

/** Validates a row again after its data changed, keeping its identity. */
function revalidate(row: DataRow, data: Record<string, unknown>, fields: FieldConfig[], state: WorkbookStore): DataRow {
  const errors = validateRow(
    data,
    fields,
    sourceRowIndex(row, 0),
    mappedKeysOf(state),
    state.validationRegistry,
    processingContext(state)
  );
  return { ...row, data, errors, isValid: !hasBlockingError(errors) };
}

/** The value of a cell after an edit in the review step. */
function editedValue(value: unknown, field: FieldConfig, state: WorkbookStore): unknown {
  return coerceEditedValue(value, field, processingContext(state), state.dateOrders[field.key]);
}

/** What a find and replace would change, row by row. */
export function rowReplacer(state: WorkbookStore, request: FindReplaceRequest): RowReplacer {
  const fields = getCurrentSheetConfig(state)?.fields ?? [];
  // The grid shows a yes or no with the texts of the host, so that is what the user looks for and writes.
  const yes = state.language.say("booleanTrue");
  const no = state.language.say("booleanFalse");
  const fromShown = (text: string) => {
    const typed = text.trim().toLowerCase();
    return typed === yes.toLowerCase() ? true : typed === no.toLowerCase() ? false : text;
  };
  return createRowReplacer(
    request,
    fields,
    (text, field) => editedValue(field.type === "boolean" ? fromShown(text) : text, field, state),
    (value, field) => (field.type === "boolean" && typeof value === "boolean" ? (value ? yes : no) : cellText(value))
  );
}

/** Keeps the transform of a column whose target did not change. */
function buildFieldMappings(
  mapping: MappingState,
  fields: FieldConfig[],
  existing: FieldMapping[] = []
): FieldMapping[] {
  return mappingStateToFieldMappings(mapping).map((m) => {
    const same = existing.find((e) => e.source === m.source && e.target === m.target);
    if (same) return same;
    const transform = fields.find((f) => f.key === m.target)?.defaultTransform;
    return transform ? { ...m, transform } : m;
  });
}

/** The mapping with an entry for each of the headers: `null` for one that has no field. */
const withEveryHeader = (headers: string[], mapping: MappingState): MappingState => ({
  ...Object.fromEntries(headers.map((h) => [h, null])),
  ...mapping,
});

/** What the saved mapping says about a file with these headers, and the headers and fields it says nothing about. */
function readSavedMapping({ fields, pipelineMappings }: SheetConfig, headers: string[]) {
  const inFile = new Set(headers);
  const keys = new Set(fields.map((f) => f.key));
  const targets = new Set<string>();
  const named = new Set<string>();
  const saved: FieldMapping[] = [];
  for (const m of pipelineMappings?.fieldMappings ?? []) {
    if (!inFile.has(m.source)) continue;
    // An empty target keeps a column out. A field that is gone from the config says nothing.
    if (!m.target || keys.has(m.target)) named.add(m.source);
    if (!m.target || targets.has(m.target)) continue;
    targets.add(m.target);
    saved.push(m);
  }
  return {
    saved,
    headers: headers.filter((h) => !named.has(h)),
    fields: fields.filter((f) => !targets.has(f.key)),
  };
}

function warnAboutConfig(config: CreateWorkbookConfig): void {
  if (typeof process !== "undefined" && process.env?.NODE_ENV === "production") return;
  const warn = (msg: string) => console.warn(`[Filefeed] ${msg}`);
  const sheet = config.sheets[0];
  if (!sheet) {
    warn("config.sheets is empty. The importer needs one sheet.");
    return;
  }
  if (config.sheets.length > 1) {
    warn(`Only the first sheet ("${sheet.name}") is used. Render one importer per sheet.`);
  }
  const transforms = { ...defaultTransforms, ...config.transformRegistry };
  const seen = new Set<string>();
  const nameOwners = new Map<string, string>();
  for (const f of sheet.fields) {
    if (seen.has(f.key)) warn(`Field key "${f.key}" is used more than once.`);
    seen.add(f.key);
    for (const [id, name] of new Map(namesOf(f).map((n) => [nameIdentity(n), n]))) {
      const owner = nameOwners.get(id);
      if (owner === undefined) nameOwners.set(id, f.key);
      else if (owner !== f.key) {
        warn(`Fields "${owner}" and "${f.key}" share the name "${name}", so a column with that name can go to the wrong one.`);
      }
    }
    if (f.defaultTransform && !transforms[f.defaultTransform]) {
      warn(`Field "${f.key}" uses the transform "${f.defaultTransform}", which is not registered.`);
    }
    if (f.type === "enum" && !f.enum?.length) {
      warn(`Field "${f.key}" has type "enum" but no enum values, so any value is accepted.`);
    }
    for (const v of f.validations ?? []) {
      if (v.type === "custom" && !(v.name && config.validationRegistry?.[v.name])) {
        warn(`Field "${f.key}" uses the custom validation "${v.name}", which is not in validationRegistry.`);
      }
    }
  }
}

/**
 * Strip existing uniqueness errors from all rows, then re-run uniqueness
 * checks from scratch. Necessary after any mutation (edit, delete) that
 * could create or resolve duplicate values.
 */
function refreshUniqueness(rows: DataRow[], fields: FieldConfig[], language: Language): DataRow[] {
  const uniqueFields = fields.filter((f) => f.unique);
  if (uniqueFields.length === 0) return rows;

  const uniqueKeys = new Set(uniqueFields.map((f) => f.key));

  const cleaned = rows.map((row) => {
    const kept = row.errors.filter(
      (e) => !(e.code === "unique" && uniqueKeys.has(e.field))
    );
    if (kept.length === row.errors.length) return row;
    return {
      ...row,
      errors: kept,
      isValid: !hasBlockingError(kept),
    };
  });

  return applyUniquenessChecks(cleaned, fields, language);
}

export const createWorkbookStore = (): StoreApi<WorkbookStore> => {
  let processingRunId = 0;
  let matchRunId = 0;
  /** The user or the AI changed the mapping of the open file. */
  let mappingChanged = false;

  return createStore<WorkbookStore>()((set, get) => ({
    ...initialState,

    setConfig: (config) => {
      warnAboutConfig(config);
      const first = config.sheets[0];
      set({
        config,
        ...(first && { currentSheet: first.slug, pipelineMappings: first.pipelineMappings }),
      });
      get().setRegistries(config);
    },

    setRegistries: (config) => {
      set({
        transformRegistry: { ...defaultTransforms, ...config.transformRegistry },
        validationRegistry: config.validationRegistry,
      });
    },

    setLanguage: (language) => {
      set({ language });
    },

    setProcessedRows: (rows) => {
      set({
        processedData: rows,
        validationErrors: extractValidationErrors(rows),
      });
    },

    setImportedData: (data) => {
      const state = get();
      const sheetConfig = getCurrentSheetConfig({ ...state, importedData: data });

      if (!sheetConfig) {
        set({ importedData: data });
        return;
      }

      // Error messages are never data, however near the header is to a field.
      const errors = errorsHeader(sheetConfig, state.language);
      const { saved, headers, fields } = readSavedMapping(sheetConfig, data.headers.filter((h) => h !== errors));
      // A saved mapping that matches nothing in this file is of no use.
      const fits = saved.length > 0;
      const savedState = fieldMappingsToMappingState(saved);
      // With the file open, the config can change because the host app saves what the user just did. After a change
      // by the user or the AI the saved mapping is used as it is, so that a cleared column does not get a field again.
      // After the last column is cleared there is no saved mapping that fits, and the file stays without a match.
      const isSameFile = data === state.importedData;
      if (!isSameFile) mappingChanged = false;
      const mappingCleared = isSameFile && state.mappingCleared;
      const isComplete = fits ? mappingChanged || headers.length === 0 || fields.length === 0 : mappingCleared;
      const runId = ++matchRunId;

      set({
        importedData: data,
        mappingState: isComplete ? withEveryHeader(data.headers, savedState) : savedState,
        pipelineMappings: fits ? { ...sheetConfig.pipelineMappings, fieldMappings: saved } : undefined,
        mappingCleared,
        valueMappings: {},
        processedData: [],
        validationErrors: [],
        isLoading: !isComplete,
      });
      if (isComplete) return;

      const ownHeaders = new Map(fileColumns(sheetConfig).flatMap((c) => c.fields.map((f) => [f.key, c.header])));
      matchHeaders(headers, fields, sheetConfig.mappingConfidenceThreshold, ownHeaders).then((matched) => {
        if (get().importedData !== data || runId !== matchRunId) return;
        const added = buildFieldMappings(matched, fields);
        const addedSources = new Set(added.map((m) => m.source));
        // Left out: a column that was saved for a field that is gone, and now has another one.
        const kept = saved.filter((m) => !addedSources.has(m.source));
        set({
          mappingState: withEveryHeader(data.headers, { ...matched, ...fieldMappingsToMappingState(kept) }),
          pipelineMappings: {
            ...(fits && sheetConfig.pipelineMappings),
            fieldMappings: [...kept, ...added],
          },
          processedData: [],
          validationErrors: [],
          isLoading: false,
        });
      });
    },

    processDataChunked: async () => {
      const state = get();
      if (!state.importedData) return false;
      const sheetConfig = getCurrentSheetConfig(state);
      if (!sheetConfig) return false;

      const rows = state.importedData.rows || [];
      const fields = sheetConfig.fields;
      const pipeline = state.pipelineMappings;
      const registry = state.transformRegistry || defaultTransforms;
      const vRegistry = state.validationRegistry;
      const fileType = state.importedData.fileType;
      const runId = ++processingRunId;

      set({ isLoading: true, processingProgress: 0 });

      const context = withInferredDateOrders(processingContext(state), rows, fields, pipeline);
      // Found per source column; an edit in the review step only knows the field.
      const dateOrders: Record<string, DateOrder> = {};
      for (const { source, target } of pipeline?.fieldMappings ?? []) {
        const order = context.dateOrders?.[source];
        if (order) dateOrders[target] = order;
      }
      set({ dateOrders });

      const BATCH =
        state.config?.processing?.chunkSize && state.config.processing.chunkSize > 0
          ? state.config.processing.chunkSize
          : PROCESSING.DEFAULT_CHUNK_SIZE;
      const processed: DataRow[] = [];
      const total = rows.length || 1;
      let lastProgressUpdate = 0;
      let lastDataUpdate = 0;
      const DATA_UPDATE_MS = 500;

      for (let start = 0; start < rows.length; start += BATCH) {
        if (runId !== processingRunId) return false;

        const end = Math.min(rows.length, start + BATCH);
        const batchRows = rows.slice(start, end);

        const batchResult = processRowBatch(
          batchRows,
          start,
          fields,
          pipeline,
          state.mappingState,
          registry,
          vRegistry,
          fileType,
          context
        );
        for (let i = 0; i < batchResult.length; i++) processed.push(batchResult[i]);

        if (runId !== processingRunId) return false;

        const now = Date.now();
        const isLast = end >= rows.length;
        if (now - lastProgressUpdate >= PROCESSING.PROGRESS_THROTTLE_MS || isLast) {
          lastProgressUpdate = now;
          const progress = Math.min(1, processed.length / total);

          // Full data snapshot only at wider intervals or the final batch
          // to avoid O(n²) copying on every progress tick.
          if (now - lastDataUpdate >= DATA_UPDATE_MS || isLast) {
            lastDataUpdate = now;
            set({ processedData: processed.slice(), processingProgress: progress });
          } else {
            set({ processingProgress: progress });
          }
        }
        await new Promise((r) => setTimeout(r, 0));
      }

      if (runId !== processingRunId) return false;

      const final = applyUniquenessChecks(processed, fields, state.language);
      set({
        processedData: final,
        validationErrors: extractValidationErrors(final),
        isLoading: false,
        processingProgress: 1,
      });
      return true;
    },

    processOnContinue: async () => {
      const state = get();
      if (!state.importedData) return false;
      const previousData = state.processedData;
      const previousErrors = state.validationErrors;
      try {
        return await get().processDataChunked();
      } catch (err) {
        set({
          isLoading: false,
          processedData: previousData,
          validationErrors: previousErrors,
          processingProgress: 0,
        });
        throw err;
      }
    },

    cancelProcessing: () => {
      processingRunId++;
      set({ isLoading: false, processingProgress: 0 });
    },

    clearImportedData: () => {
      processingRunId++;
      set({
        importedData: null,
        aiMappingPending: false,
        isLoading: false,
        mappingState: {},
        processedData: [],
        validationErrors: [],
      });
    },

    setMapping: (mapping) => {
      const fieldMappings = mappingStateToFieldMappings(mapping);
      mappingChanged = true;
      processingRunId++;
      set({
        mappingState: mapping,
        pipelineMappings: { fieldMappings },
        mappingCleared: fieldMappings.length === 0,
        isLoading: false,
        processingProgress: 0,
        processedData: [],
        validationErrors: [],
      });
    },

    setMappingBatch: (mapping) => {
      const state = get();
      const sheetConfig = getCurrentSheetConfig(state);
      const fm = buildFieldMappings(
        mapping,
        sheetConfig?.fields ?? [],
        state.pipelineMappings?.fieldMappings
      );
      mappingChanged = true;
      processingRunId++;
      set({
        mappingState: mapping,
        pipelineMappings: { fieldMappings: fm },
        mappingCleared: fm.length === 0,
        processedData: [],
        validationErrors: [],
      });
    },

    updateMapping: (sourceColumn, targetField) => {
      const state = get();
      const sheetConfig = getCurrentSheetConfig(state);
      const newMapping: MappingState = { ...state.mappingState };
      if (targetField) {
        for (const [src, tgt] of Object.entries(newMapping)) {
          if (src !== sourceColumn && tgt === targetField) newMapping[src] = null;
        }
      }
      newMapping[sourceColumn] = targetField;

      const existing = state.pipelineMappings?.fieldMappings || [];
      let next: FieldMapping[] = existing.filter((m) => m.source !== sourceColumn);
      if (targetField) {
        next = next.filter((m) => m.target !== targetField);
        const same = existing.find((m) => m.source === sourceColumn && m.target === targetField);
        const transform = sheetConfig?.fields.find((x) => x.key === targetField)?.defaultTransform;
        next.push(same ?? { source: sourceColumn, target: targetField, ...(transform && { transform }) });
      }

      mappingChanged = true;
      processingRunId++;
      set({
        mappingState: newMapping,
        pipelineMappings: {
          ...(state.pipelineMappings || {}),
          fieldMappings: next,
        },
        mappingCleared: next.length === 0,
        isLoading: false,
        processingProgress: 0,
        processedData: [],
        validationErrors: [],
      });
    },

    setFieldMappings: (fieldMappings) => {
      const state = get();
      const byTarget = new Map<string, FieldMapping>();
      for (const m of fieldMappings || []) {
        if (!m.target) continue;
        byTarget.set(m.target, { ...m });
      }
      const compacted: FieldMapping[] = Array.from(byTarget.values());
      mappingChanged = true;
      processingRunId++;
      set({
        pipelineMappings: {
          ...(state.pipelineMappings || {}),
          fieldMappings: compacted,
        },
        mappingCleared: compacted.length === 0,
        mappingState: withEveryHeader(Object.keys(state.mappingState), fieldMappingsToMappingState(compacted)),
        isLoading: false,
        processingProgress: 0,
        processedData: [],
        validationErrors: [],
      });
    },

    bulkApplyValueMappings: (perFieldMappings) => {
      const state = get();
      const sheetConfig = getCurrentSheetConfig(state);
      if (!sheetConfig) return;
      const fields = sheetConfig.fields;

      // Pre-build lower-case lookup tables to avoid repeated normalisation
      // when mapping is applied to thousands of rows.
      const lowerLookup: Record<string, Map<string, string>> = {};
      for (const [fieldKey, mappings] of Object.entries(perFieldMappings)) {
        if (!mappings || Object.keys(mappings).length === 0) continue;
        const m = new Map<string, string>();
        for (const [src, tgt] of Object.entries(mappings)) {
          if (src && tgt) m.set(src.toLowerCase(), tgt);
        }
        if (m.size > 0) lowerLookup[fieldKey] = m;
      }
      if (Object.keys(lowerLookup).length === 0) return;

      const updated = state.processedData.map((row) => {
        const newData = { ...row.data };
        let changed = false;
        for (const fieldKey of Object.keys(lowerLookup)) {
          const v = newData[fieldKey];
          if (v == null || v === "") continue;
          const key = String(v).trim().toLowerCase();
          const tgt = lowerLookup[fieldKey].get(key);
          if (tgt && tgt !== newData[fieldKey]) {
            newData[fieldKey] = tgt;
            changed = true;
          }
        }
        if (!changed) return row;
        return revalidate(row, newData, fields, state);
      });

      // Remembered, so going back to the mapping step does not undo the fixes.
      const mergedValueMappings: Record<string, Record<string, string>> = {
        ...(state.valueMappings || {}),
      };
      for (const [fieldKey, mappings] of Object.entries(perFieldMappings)) {
        mergedValueMappings[fieldKey] = {
          ...(mergedValueMappings[fieldKey] || {}),
          ...mappings,
        };
      }

      const final = refreshUniqueness(updated, fields, state.language);
      set({
        processedData: final,
        validationErrors: extractValidationErrors(final),
        valueMappings: mergedValueMappings,
      });
    },

    updateRowData: (rowId, fieldKey, value) => {
      const state = get();
      const sheetConfig = getCurrentSheetConfig(state);
      if (!sheetConfig) return;

      const idx = state.processedData.findIndex((r) => r.id === rowId);
      if (idx === -1) return;

      const row = state.processedData[idx];
      const field = sheetConfig.fields.find((f) => f.key === fieldKey);
      if (!field) return;
      const coerced = editedValue(value, field, state);
      if (Object.is(coerced, row.data[fieldKey])) return;
      const updatedRow = revalidate(row, { ...row.data, [fieldKey]: coerced }, sheetConfig.fields, state);

      const updatedData = state.processedData.slice();
      updatedData[idx] = updatedRow;

      const final = refreshUniqueness(updatedData, sheetConfig.fields, state.language);
      set({
        processedData: final,
        validationErrors: extractValidationErrors(final),
      });
    },

    replaceInRows: (request) => {
      const state = get();
      const sheetConfig = getCurrentSheetConfig(state);
      if (!sheetConfig) return 0;
      const fields = sheetConfig.fields;
      const replacer = rowReplacer(state, request);

      let cells = 0;
      const updated = state.processedData.map((row) => {
        const changes = replacer(row);
        if (!changes) return row;
        cells += Object.keys(changes).length;
        return revalidate(row, { ...row.data, ...changes }, fields, state);
      });
      if (cells === 0) return 0;

      const final = refreshUniqueness(updated, fields, state.language);
      set({
        processedData: final,
        validationErrors: extractValidationErrors(final),
      });
      return cells;
    },

    deleteRow: (rowId) => {
      const state = get();
      const sheetConfig = getCurrentSheetConfig(state);
      const filtered = state.processedData.filter((row) => row.id !== rowId);
      const final = sheetConfig
        ? refreshUniqueness(filtered, sheetConfig.fields, state.language)
        : filtered;
      set({
        processedData: final,
        validationErrors: extractValidationErrors(final),
      });
    },

    deleteInvalidRows: () => {
      const state = get();
      const sheetConfig = getCurrentSheetConfig(state);
      const kept = state.processedData.filter((row) => row.isValid);
      const final = sheetConfig
        ? refreshUniqueness(kept, sheetConfig.fields, state.language)
        : kept;
      set({
        processedData: final,
        validationErrors: extractValidationErrors(final),
      });
    },

    setLoading: (loading) => {
      set({ isLoading: loading });
    },

    setAiMappingPending: (pending) => {
      if (get().aiMappingPending === pending) return;
      set({ aiMappingPending: pending });
    },

    reset: () => {
      processingRunId++;
      set({ ...initialState, language: get().language });
    },
  }));
};
