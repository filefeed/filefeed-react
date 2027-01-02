import type { LanguageProps } from "../provider/LanguageContext";

export type FieldType = "string" | "number" | "email" | "date" | "boolean" | "phone" | "enum";

export interface CreateWorkbookConfig {
  name: string;
  /** The first sheet is the one the importer uses. */
  sheets: SheetConfig[];
  /** Your own transforms, added to the built-in ones. Same name wins over a built-in. */
  transformRegistry?: TransformRegistry;
  /** Functions referenced by `{ type: "custom", name }` validation rules. */
  validationRegistry?: ValidationRegistry;
  processing?: ProcessingOptions;
  /**
   * Optional URL the SDK can POST to in order to obtain AI-driven value
   * mapping suggestions. Receives `{ buckets: BucketRequest[] }`, expects
   * `{ results: [{ fieldKey, mappings: [{ source, target, confidence }] }] }`.
   * Falls back silently to the local synonym/fuzzy strategy if the endpoint
   * is unset or fails.
   */
  aiSuggestEndpoint?: string;
  /**
   * Optional URL the SDK can POST to for AI-driven column mapping.
   * Called once per import after local fuzzy matching, with ALL headers, the
   * target schema, the local mapping as a hint and a few sample values per
   * header: `{ headers, fields, localMappings, samples }`. Expects
   * `{ mappings: [{ source, target | null, confidence }] }` covering every
   * header. Confident replies (>= 0.6) are authoritative: they can add,
   * replace or remove a local match. While the request is in flight
   * `aiMappingPending` is true and the Continue button is blocked (12 s cap).
   * Falls back silently to the local mapping if unset or if the request fails.
   * Columns the user mapped by hand while waiting are never overridden, and the
   * request is skipped when the sheet has saved `pipelineMappings`. When they
   * arrive while the request is in flight, the request ends. No request starts
   * after the user changed a match in the open file.
   */
  aiColumnSuggestEndpoint?: string;
  /** @deprecated Has no effect. */
  labels?: string[];
  /** @deprecated Has no effect. */
  namespace?: string;
  /** @deprecated Has no effect. */
  spaceId?: string;
  /** @deprecated Has no effect. */
  environmentId?: string;
  /** @deprecated Has no effect. */
  metadata?: Record<string, unknown>;
}

export interface SheetConfig {
  name: string;
  slug: string;
  fields: FieldConfig[];
  /** How similar a header must be to a field to be matched, 0 to 1. Default 0.7. */
  mappingConfidenceThreshold?: number;
  /**
   * Saved mapping to start from, used when its columns are in the file. The
   * columns that it does not name are matched automatically with the fields that
   * it gives no column. To keep a column out of that, name it with an empty
   * target: `{ source: "Fax", target: "" }`. When the config changes after the
   * user or the AI changed a match in the open file, this mapping is used alone,
   * and a file whose last column was cleared stays without a match.
   */
  pipelineMappings?: PipelineMappings;
}

export interface FieldConfig {
  key: string;
  label: string;
  type: FieldType;
  required?: boolean;
  /** Every value in the column must be different. Blank values are ignored. */
  unique?: boolean;
  validations?: ValidationRule[];
  /** Shown to the user next to the field in the mapping step. */
  description?: string;
  /**
   * Other names a column for this field can have, for example `["DOB", "Birth date"]`.
   * The automatic matching compares a header with each of them as it does with `label`.
   */
  alternativeNames?: string[];
  /** Name of a transform applied unless the user picks another one. */
  defaultTransform?: string;
  /** Allowed values for `type: "enum"`. Matched without regard to case. */
  enum?: string[];
  format?: NumberFormat | DateFormat;
}

export interface NumberFormat {
  /** Round to this many decimal places. */
  digits?: number;
}

export interface DateFormat {
  /** Output format for this field, for example "dd/MM/yyyy". Overrides `processing.dateOutputFormat`. */
  output?: string;
}

export interface ValidationRule {
  /**
   * `min` and `max` compare numbers and dates by value, and text by length.
   * Blank values are only checked by `required` and `custom`.
   */
  type: "regex" | "min" | "max" | "custom";
  value?: string | number;
  /** Defaults to a message built from the field label and the rule. */
  message?: string;
  name?: string;
  args?: Record<string, unknown>;
}


export interface ProcessingOptions {
  /**
   * Rows handled per batch. Setting it also splits submission: `onSubmitChunk`
   * (or `FilefeedSheet`'s `onSubmit`) is called once per batch of this size.
   */
  chunkSize?: number;
  /** Largest accepted file, in bytes. */
  maxFileSize?: number;
  /** Largest accepted number of data rows. */
  maxRows?: number;
  /**
   * Drop the last row of the file when it reads like instructions
   * ("Accepted values: ...") rather than data. Off by default.
   */
  autoDetectMetadataRow?: boolean;
  /** Rows of the file to ignore, counted from 1 (the first row of the file). */
  skipRows?: number[];
  /**
   * Show the link "Download a template" on the first step: an Excel file with one
   * header cell for each field. Default true. Not shown while `skipRows` has a
   * row number, because a row added to the template could be a skipped one.
   */
  templateDownload?: boolean;
  /** Output format for date fields. Tokens: yyyy, yy, MMM, MM, M, dd, d. Default "yyyy-MM-dd". */
  dateOutputFormat?: string;
  /**
   * How to read dates that are valid both ways, such as 03/04/2024. When unset,
   * the importer looks for a value in the column that settles it (12/25/2024)
   * and falls back to day first.
   */
  dateInputOrder?: "dmy" | "mdy";
  /**
   * Let the user submit while some rows still have errors. Default false:
   * Submit stays blocked until every row is fixed or deleted.
   */
  allowInvalidRows?: boolean;
  /**
   * When true the user can continue from the mapping step even if some
   * required target fields have no source column. Processing still runs
   * validation, so every row gets one error per unmapped required field
   * ("External ID is required and your file has no column for it") and the
   * review step shows those rows as invalid. Default false: Continue stays
   * blocked until every required field is mapped.
   */
  allowUnmappedRequired?: boolean;
}

export interface MetadataRowInfo {
  rowIndex: number;
  hints: Record<string, string>;
}

export type FileType = "csv" | "excel" | "xlsx" | "xls";

export interface ImportedData {
  headers: string[];
  rows: Record<string, unknown>[];
  fileName?: string;
  fileType?: FileType;
  /** The sheet the rows come from. Excel files only. */
  sheetName?: string;
  /** Number of the row in the file that holds the headers, counted from 1. */
  headerRow?: number;
  metadataRow?: MetadataRowInfo;
}

export interface MappingState {
  [sourceColumn: string]: string | null;
}

export interface FieldMapping {
  source: string;
  target: string;
  /** Transform name. `null` means the user chose none, even if the field has a default. */
  transform?: string | null;
  confidence?: number;
  valueMappings?: Record<string, string>;
}

export interface PipelineMappings {
  options?: {
    delimiter?: string;
    skipHeaderRow?: boolean;
    detectTypes?: boolean;
    validateData?: boolean;
  };
  fieldMappings: FieldMapping[];
  transformations?: Record<string, string>;
  validations?: Record<string, unknown>;
}
export type TransformFn = (value: unknown) => unknown;
export type TransformRegistry = Record<string, TransformFn>;
export type ValidationFn = (
  value: unknown,
  field: FieldConfig,
  rowIndex: number,
  rowData: Record<string, unknown>,
  args?: Record<string, unknown>
) => string | ValidationError | boolean | null | undefined | void;
export type ValidationRegistry = Record<string, ValidationFn>;

export type ValidationCode =
  | "required"
  | "unmapped"
  | "type"
  | "enum"
  | "regex"
  | "min"
  | "max"
  | "unique"
  | "custom";

export interface ValidationError {
  /** Index of the row in the imported data, counted from 0. Does not change when other rows are deleted. */
  row: number;
  field: string;
  message: string;
  /** Rows with only warnings still count as valid. */
  severity: "error" | "warning";
  code?: ValidationCode;
}

export interface DataRow {
  id: string;
  data: Record<string, unknown>;
  errors: ValidationError[];
  isValid: boolean;
}

export interface WorkbookState {
  config: CreateWorkbookConfig;
  currentSheet: string;
  importedData: ImportedData | null;
  mappingState: MappingState;
  processedData: DataRow[];
  validationErrors: ValidationError[];
  isLoading: boolean;
  /** True while the AI column-mapping request (aiColumnSuggestEndpoint) is in flight. */
  aiMappingPending: boolean;
  pipelineMappings?: PipelineMappings;
  transformRegistry?: TransformRegistry;
  validationRegistry?: ValidationRegistry;
  processingProgress?: number;
  valueMappings?: Record<string, Record<string, string>>;
}

export interface FilefeedError {
  type: "import" | "processing" | "submit";
  message: string;
  originalError?: unknown;
}

export interface FilefeedEvents {
  /** The file was read. Fires before mapping. */
  onDataImported?: (data: ImportedData) => void;
  onMappingChanged?: (mapping: MappingState) => void;
  /** Validation of the whole file finished. Receives every error found. */
  onValidationComplete?: (errors: ValidationError[]) => void;
  /**
   * The user pressed Submit. Receives all rows in one call. Return a promise to
   * keep the importer in a submitting state; if it rejects, the error is shown
   * and the user keeps their data. Not called when `onSubmitChunk` is set.
   */
  onWorkbookComplete?: (data: DataRow[]) => void | Promise<void>;
  /**
   * Receives the rows in batches instead. A failed batch is retried once. If it
   * fails again the error is shown, and pressing Submit continues from that batch.
   */
  onSubmitChunk?: (args: {
    rows: DataRow[];
    chunkIndex: number;
    totalChunks: number;
  }) => void | Promise<void>;
  onSubmitStart?: () => void;
  onSubmitComplete?: () => void;
  onStepChange?: (step: "import" | "mapping" | "review") => void;
  onMetadataRowDetected?: (info: MetadataRowInfo) => void;
  /** Fires with `true` when the AI column-mapping request starts and `false` when it settles (success, failure or timeout). */
  onAiMappingStateChange?: (pending: boolean) => void;
  onReset?: () => void;
  /** The same message is also shown to the user inside the importer. */
  onError?: (error: FilefeedError) => void;
}

export interface FilefeedSDKProps extends LanguageProps {
  config: CreateWorkbookConfig;
  events?: FilefeedEvents;
  theme?: "light" | "dark";
  className?: string;
}

export interface MappingInterfaceProps {
  importedHeaders: string[];
  fields: FieldConfig[];
  mapping: MappingState;
  /** `changedColumn` is the column the user changed. */
  onMappingChange: (mapping: MappingState, changedColumn?: string) => void;
  confidenceThreshold?: number;
  importedData?: ImportedData;
  onBack?: () => void;
  onContinue?: () => void;
  fieldMappings?: FieldMapping[];
  onFieldMappingsChange?: (mappings: FieldMapping[]) => void;
  transformRegistry?: TransformRegistry;
  isProcessing?: boolean;
  canContinue?: boolean;
  /** Blocks Continue and relabels it while the AI column mapping is still running. */
  aiMappingPending?: boolean;
  /**
   * Mirrors `ProcessingOptions.allowUnmappedRequired`. Only changes the copy of
   * the inline notice about required fields that are not in the file; the
   * gating itself comes through `canContinue`.
   */
  allowUnmappedRequired?: boolean;
  /**
   * Source columns whose current target was set by the AI column mapping.
   * Used for the small confidence dot next to the target select.
   */
  aiMappedSources?: string[];
  /** Where the columns come from, for example `Sheet "Employees", 1 of 3. Headers in row 1.` */
  sourceSummary?: string;
  /** Called when the user wants another sheet or header row. Needs `sourceSummary`. */
  onChangeSource?: () => void;
}

export interface FilefeedWorkbookRef {
  /** True once a file was loaded or something was typed in, and not yet submitted. */
  hasData: () => boolean;
  /** Clears everything and returns to the first step. */
  reset: () => void;
  cancelProcessing: () => void;
}
