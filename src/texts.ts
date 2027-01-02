/** Writes a number in the format of the `locale` of the importer. */
export type NumberWriter = (value: number) => string;

type Places = Record<string, string | number>;
type NoPlaces = Record<never, never>;

/**
 * One text of the importer: a string with named places such as `{label}`, or a
 * function that gets the same names and returns the text, for a language whose
 * words change with a number. A number in a place of a string is written in
 * the format of `locale`; a function gets it as a number, and `write` to do the
 * same.
 */
export type FilefeedText<P extends Places = NoPlaces> = string | ((places: P, write: NumberWriter) => string);

/** Names and examples of the built-in transforms. Add the ones of your own transforms here. */
export const TRANSFORM_LABELS: Record<string, string> = {
  toLowerCase: "Make lowercase",
  toUpperCase: "Make UPPERCASE",
  capitalize: "Capitalize each word",
  trim: "Trim extra spaces",
  toNumber: "Treat as number",
  formatPhoneNumber: "Keep phone digits only",
  formatEmail: "Clean up email",
};

export const TRANSFORM_EXAMPLES: Record<string, string> = {
  toLowerCase: "BARRY → barry",
  toUpperCase: "barry → BARRY",
  capitalize: "BARRY EXAMPLE → Barry Example",
  trim: "  barry   → barry",
  toNumber: '"1020.50" → 1020.5',
  formatPhoneNumber: "(077) 1234-5678 → 07712345678",
  formatEmail: "  JOHN@Example.COM → john@example.com",
};

/** The names and examples of transforms, built-in ones and your own: `"transformLabel.trim"`, `"transformExample.trim"`. */
type TransformTexts = Record<`transformLabel.${string}` | `transformExample.${string}`, FilefeedText>;

const withPrefix = (prefix: "transformLabel" | "transformExample", texts: Record<string, string>): TransformTexts =>
  Object.fromEntries(Object.entries(texts).map(([name, text]) => [`${prefix}.${name}`, text]));

const text = <P extends Places = NoPlaces>(value: FilefeedText<P>): FilefeedText<P> => value;
const plural = (count: number, one: string, many: string): string => (count === 1 ? one : many);

const catalogue = {
  // ── Around the steps ──
  importerLabel: text("Data import"),
  importerClose: text("Close importer"),
  closeTitle: text("Close the importer?"),
  closeMessage: text("Your data and changes will be lost."),
  closeCancel: text("Keep working"),
  closeConfirm: text("Close importer"),
  noticeDismiss: text("Dismiss"),
  crashMessage: text("Something went wrong in the importer."),
  crashRetry: text("Try again"),
  /** Between the items of a list, for example of the allowed values. */
  separator: text(", "),
  /**
   * What a yes or no column shows, and what find and replace looks for in it. The value in the rows
   * stays `true` or `false`, and the words that are read from a file do not change.
   */
  booleanTrue: text("true"),
  booleanFalse: text("false"),

  // ── First step ──
  importStep: text("Step 1 of 3"),
  /** Shown when the sheet has no name. */
  importNoName: text("Data"),
  importFields: text<{ count: number; required: number }>(
    ({ count, required }) => `${count} ${plural(count, "field", "fields")}${required > 0 ? `, ${required} required` : ""}`
  ),
  dropLabel: text("File drop zone"),
  dropTitle: text("Drop your file here"),
  dropFormats: text("Excel or CSV"),
  dropChoose: text("Choose file"),
  dropManual: text("Enter manually"),
  dropTemplate: text("Download a template"),
  /** `slug` is the slug of the sheet. The name always gets the extension of an Excel file, ".xlsx". */
  templateFileName: text<{ slug: string }>("{slug}-template.xlsx"),

  // ── Rows typed by hand ──
  manualLabel: text("Manual entry"),
  manualRow: text("Row"),
  manualCell: text<{ label: string; row: string }>("{label}, row {row}"),
  manualBack: text("Back"),
  manualSubmit: text("Submit"),
  manualSubmitRows: text<{ count: number }>(({ count }) => `Submit ${count} ${plural(count, "row", "rows")}`),
  manualBlocked: text("Fix the rows with errors to submit"),

  // ── The filter above the rows ──
  filterLabel: text("Filter rows"),
  filterAll: text("All"),
  filterValid: text("Valid"),
  filterInvalid: text("With errors"),

  // ── Files that cannot be read ──
  fileUnsupported: text<{ name: string }>('"{name}" is not a supported file. Use .csv, .tsv, .txt, .xlsx or .xls.'),
  fileTooLarge: text<{ size: string; limit: string }>("The file is {size} MB. The limit is {limit} MB."),
  fileExcelTooLarge: text<{ size: string; limit: string }>(
    "The Excel file is {size} MB. The limit is {limit} MB. Save it as CSV to import more."
  ),
  fileExcelPassword: text("The Excel file is protected with a password. Remove the password and try again."),
  fileExcelDamaged: text("The Excel file could not be read. It may be damaged or not a real Excel file."),
  fileUnreadable: text("The file could not be read."),
  fileStrayQuote: text<{ row: string }>("The file could not be read: there is a stray or unclosed quote near row {row}."),
  fileEmpty: text("The file is empty."),
  fileNoRows: text("The file has column headers but no rows of data."),
  fileTooManyRows: text<{ count: number; limit: number }>("The file has {count} rows. The limit is {limit}."),
  fileNotProcessed: text("The file could not be processed."),
  /**
   * The name of a column with no header. It is also the name in `ImportedData.headers`,
   * so saved `pipelineMappings` find such a column only under the same text.
   */
  fileUnnamedColumn: text<{ number: string }>("Column {number}"),

  // ── The sheet and the header row ──
  sourceRow: text<{ row: string }>("Headers in row {row}."),
  sourceSheet: text<{ sheet: string; row: string }>('Sheet "{sheet}". Headers in row {row}.'),
  sourceSheets: text<{ sheet: string; position: number; count: number; row: string }>(
    ({ sheet, position, count, row }) => `Sheet "${sheet}", ${position} of ${count}. Headers in row ${row}.`
  ),
  sourceChange: text("Change"),
  sourceChangeRow: text("Change the header row"),
  sourceChangeSheet: text("Change the sheet or header row"),
  pickerRowTitle: text("Choose the header row"),
  pickerSheetTitle: text("Choose the sheet and the header row"),
  pickerHelp: text("The header row holds the column names. Rows above it are not imported."),
  pickerSheets: text("Sheet"),
  pickerSheet: text<{ sheet: string }>('Sheet "{sheet}"'),
  pickerRows: text("Header row"),
  pickerFileTable: text("First rows of the file"),
  pickerSheetTable: text("First rows of the sheet"),
  pickerRow: text<{ row: string; values: string }>("Row {row}: {values}"),
  pickerMoreRows: text<{ shown: number; count: number }>("The first {shown} of {count} rows with content."),
  pickerMoreColumns: text<{ shown: number; count: number }>("The first {shown} of {count} columns."),
  pickerNoRows: text<{ row: string }>("There are no rows of data below row {row}."),
  pickerTooManyRows: text<{ count: number; row: string; limit: number }>(
    "There are {count} rows below row {row}. The limit is {limit}."
  ),
  pickerCancel: text("Cancel"),
  pickerConfirm: text<{ row: string }>("Use row {row} as headers"),

  // ── Mapping step ──
  mappingProgress: text<{ mapped: number; count: number }>(
    ({ mapped, count }) => `Mapped ${mapped} of ${count} ${plural(count, "field", "fields")}`
  ),
  mappingProgressLabel: text("Fields mapped"),
  mappingBack: text("Back"),
  mappingContinue: text("Continue"),
  mappingMatching: text("Matching columns…"),
  mappingProcessing: text("Processing…"),
  mappingMissing: text("Not in your file:"),
  /** Comes after `mappingMissing`. */
  mappingMissingFields: text<{ fields: string }>("{fields}."),
  mappingMissingAllowed: text("You can continue. Rows will be flagged where these are missing."),
  mappingMissingBlocked: text("Map these fields to continue."),
  mappingShowOptional: text<{ count: number }>(({ count }) => `Show ${count} unmapped ${plural(count, "field", "fields")}`),
  mappingHideOptional: text<{ count: number }>(({ count }) => `Hide ${count} unmapped ${plural(count, "field", "fields")}`),
  mappingOptionalFields: text<{ fields: string }>("Optional, not mapped: {fields}."),
  mappingTable: text("Column mapping"),
  mappingColumnHead: text("Column in your file"),
  mappingSamplesHead: text("Sample values"),
  mappingFieldHead: text("Maps to"),
  mappingTransformHead: text("Transform"),
  mappingNoSamples: text("No values"),
  mappingRequired: text("required"),
  mappingField: text<{ column: string }>("Maps {column} to"),
  mappingFieldEmpty: text("Leave unmapped"),
  mappingFieldClear: text<{ column: string }>("Clear mapping for {column}"),
  mappingFieldNotFound: text("No field with that name"),
  mappingFieldTaken: text<{ column: string }>("now on {column}"),
  mappingByAi: text("Matched by AI"),
  mappingByName: text("Header matches the field name"),
  mappingBySimilarName: text("Similar header name, please check"),
  transformAdd: text("Add a transform"),
  transformAddLabel: text<{ column: string }>("Add a transform for {column}"),
  transformCurrent: text<{ transform: string }>("Transform: {transform}"),
  transformCurrentLabel: text<{ column: string; transform: string }>("Transform for {column}: {transform}"),
  transformList: text<{ column: string }>("Transform for {column}"),
  transformNone: text("No transform"),

  // ── Review step ──
  reviewTitle: text("Review and fix"),
  reviewProgress: text<{ percent: number }>("Processing {percent}%"),
  reviewReplace: text("Find and replace"),
  reviewDownload: text("Download rows with errors"),
  reviewDelete: text<{ count: number }>(
    ({ count }, write) => `Delete ${write(count)} ${plural(count, "row", "rows")} with errors`
  ),
  reviewBack: text("Back to mapping"),
  reviewSubmit: text("Submit"),
  reviewSubmitRows: text<{ count: number }>(({ count }, write) => `Submit ${write(count)} ${plural(count, "row", "rows")}`),
  reviewBlocked: text<{ count: number }>(
    ({ count }, write) =>
      `${write(count)} ${plural(count, "row has errors. Fix or delete it", "rows have errors. Fix or delete them")} to submit.`
  ),
  reviewTable: text("Imported rows"),
  reviewActionsHead: text("Actions"),
  reviewDeleteRow: text("Delete row"),
  reviewNoRows: text("No rows left."),
  reviewNoValidRows: text("No valid rows yet."),
  reviewNoInvalidRows: text("No rows with errors."),
  /** `slug` is the slug of the sheet. The name always gets the extension of the file: ".xlsx", or ".csv" when it cannot be an Excel file. */
  errorsFileName: text<{ slug: string }>("{slug}-errors.xlsx"),
  /**
   * The header of the column with the messages in the file of rows with errors.
   * A file with this column is read back with no column to match, as long as the text is the same.
   */
  errorsFileHeader: text("Errors"),

  // ── Values that are not allowed ──
  enumProblem: text<{ count: number; columns: number }>(
    ({ count, columns }) =>
      `${count} ${plural(count, "value is", "different values are")} not allowed in ${columns} ` +
      `${plural(columns, "column", "columns")}. Click a highlighted cell to replace it.`
  ),
  enumLoading: text("Looking for suggestions"),
  enumApply: text<{ count: number }>(({ count }) => `Apply ${count} ${plural(count, "suggestion", "suggestions")}`),
  enumCell: text<{ label: string; value: string }>("{label}: {value} is not an allowed value. Choose a replacement."),
  enumAllowed: text<{ values: string }>("Allowed values: {values}"),
  enumReplace: text("Replace with"),
  enumChoose: text("Choose a value"),
  enumReplaceAll: text<{ count: number }>("Replace in all {count} rows with this value"),
  enumCancel: text("Cancel"),
  enumConfirm: text("Apply"),

  // ── Find and replace ──
  replaceLabel: text("Find and replace"),
  replaceFind: text("Find"),
  replaceIn: text("In"),
  replaceAllColumns: text("All columns"),
  replaceMatch: text("Match"),
  replaceWholeCell: text("Whole cell"),
  replacePartOfCell: text("Part of the cell"),
  replaceWith: text("Replace with"),
  replaceWithNothing: text("Leave empty to clear"),
  replaceFound: text<{ cells: number; rows: number }>(
    ({ cells, rows }, write) =>
      `${write(cells)} ${plural(cells, "cell", "cells")} in ${write(rows)} ${plural(rows, "row", "rows")}`
  ),
  replaceClose: text("Close"),
  replaceConfirm: text<{ count: number }>(({ count }, write) => `Replace in ${write(count)} ${plural(count, "cell", "cells")}`),
  replaceDone: text<{ count: number }>(({ count }, write) => `${write(count)} ${plural(count, "cell", "cells")} changed.`),

  // ── Submit ──
  submitDone: text<{ count: number }>(({ count }, write) => `${write(count)} ${plural(count, "row", "rows")} submitted.`),
  /** Shown when `onSubmit` fails with no message of its own. */
  submitFailed: text("Something went wrong."),
  /** `reason` is the message of your error, or `submitFailed`. */
  submitStopped: text<{ reason: string; sent: number; count: number }>(
    ({ reason, sent, count }) => `${reason} ${sent} of ${count} parts were sent. Submit again to continue.`
  ),

  // ── Messages of the rules. They are also in `ValidationError.message` ──
  ruleRequired: text<{ label: string }>("{label} is required"),
  ruleNoColumn: text<{ label: string }>("{label} is required and your file has no column for it"),
  ruleNumber: text<{ label: string }>("{label} must be a valid number"),
  ruleEmail: text<{ label: string }>("{label} must be a valid email address"),
  ruleDate: text<{ label: string }>("{label} must be a valid date"),
  ruleBoolean: text<{ label: string }>("{label} must be true or false"),
  rulePhone: text<{ label: string }>("{label} must be a valid phone number (7-15 digits)"),
  ruleEnum: text<{ label: string; values: string }>("{label} must be one of: {values}"),
  ruleRegex: text<{ label: string }>("{label} is not in the expected format"),
  ruleRegexInvalid: text<{ pattern: string }>("Invalid regex pattern: {pattern}"),
  /** `limit` is the `value` of the rule as you wrote it, so as a string, here and in the five below. */
  ruleMin: text<{ label: string; limit: string }>("{label} must be at least {limit}"),
  ruleMax: text<{ label: string; limit: string }>("{label} must be at most {limit}"),
  ruleMinDate: text<{ label: string; limit: string }>("{label} must be on or after {limit}"),
  ruleMaxDate: text<{ label: string; limit: string }>("{label} must be on or before {limit}"),
  ruleMinLength: text<{ label: string; limit: string }>("{label} must be at least {limit} characters"),
  ruleMaxLength: text<{ label: string; limit: string }>("{label} must be at most {limit} characters"),
  ruleCustom: text<{ label: string }>("{label} is not valid"),
  ruleCustomFailed: text<{ label: string }>("{label}: custom validator threw an error"),
  ruleUnique: text<{ label: string; value: string }>("{label} must be unique. Duplicate value '{value}' found"),

  // ── ValueMappingStep ──
  valuesTitle: text("Map values to your schema"),
  valuesHelp: text(
    "Some values in your file don't match the target options. Confirm or adjust the suggested mappings before continuing."
  ),
  valuesApply: text<{ count: number }>(({ count }) => `Apply ${count} ${plural(count, "suggestion", "suggestions")}`),
  valuesUnique: text("Unique values"),
  valuesResolved: text("Resolved"),
  valuesSuggested: text("Auto-suggested"),
  valuesUnmatched: text<{ count: number }>(({ count }) => `${count} unmatched ${plural(count, "value", "values")}`),
  valuesFieldResolved: text("Resolved"),
  valuesTargets: text<{ values: string }>("Target options: {values}"),
  valuesRows: text<{ count: number }>(({ count }, write) => `${write(count)} ${plural(count, "row", "rows")}`),
  valuesChoose: text("Select target"),
  valuesNotFound: text("No option"),
  valuesTarget: text<{ value: string }>("Value for {value}"),
  valuesHigh: text<{ percent: number }>("{percent}% high"),
  valuesMedium: text<{ percent: number }>("{percent}% medium"),
  valuesLow: text<{ percent: number }>("{percent}% low"),
  valuesNoMatch: text("No match"),
  valuesBack: text("Back to mapping"),
  valuesContinue: text("Continue to review"),
};

/** Every text that a user of the importer can see or hear. */
export type FilefeedTexts = typeof catalogue & TransformTexts;

/** The English texts, for a look at what there is to change. To change one, use the prop `texts`. */
export const defaultTexts: FilefeedTexts = {
  ...catalogue,
  ...withPrefix("transformLabel", TRANSFORM_LABELS),
  ...withPrefix("transformExample", TRANSFORM_EXAMPLES),
};

type Key = keyof typeof catalogue;
type PlacesOf<K extends Key> = Extract<(typeof catalogue)[K], (...args: never[]) => string> extends (
  places: infer P,
  write: NumberWriter
) => string
  ? P
  : never;
type Rest<K extends Key> = keyof PlacesOf<K> extends never ? [] : [places: PlacesOf<K>];

/** The texts and the format of numbers that one importer uses. */
export interface Language {
  say: <K extends Key>(key: K, ...places: Rest<K>) => string;
  write: NumberWriter;
  /** A size in MB with one decimal, never grouped. */
  megabytes: (bytes: number) => string;
  transformLabel: (name: string) => string;
  transformExample: (name: string) => string | undefined;
}

/** Puts the values into the places. What is not a place stays, and a value is never read for places again. */
const fill = (template: string, places: Places, write: NumberWriter): string =>
  template.replace(/\{(\w+)\}/g, (found, name: string) => {
    if (!Object.prototype.hasOwnProperty.call(places, name)) return found;
    const value = places[name];
    return typeof value === "number" ? write(value) : value;
  });

const DEFAULT_LOCALE = "en-US";

/** A tag that the browser does not accept, such as "de_DE", must not take the page down. */
function checkedLocale(locale: string): string {
  try {
    new Intl.NumberFormat(locale);
    return locale;
  } catch {
    console.warn(`[Filefeed] "${locale}" is not a valid locale. Numbers are written as in ${DEFAULT_LOCALE}.`);
    return DEFAULT_LOCALE;
  }
}

export function createLanguage(texts: Partial<FilefeedTexts> = {}, locale: string = DEFAULT_LOCALE): Language {
  const checked = checkedLocale(locale);
  const numbers = new Intl.NumberFormat(checked);
  const sizes = new Intl.NumberFormat(checked, { minimumFractionDigits: 1, maximumFractionDigits: 1, useGrouping: false });
  const write: NumberWriter = (value) => numbers.format(value);
  const tell = (value: FilefeedText<never>, places: Places): string =>
    typeof value === "function" ? value(places as never, write) : fill(value, places, write);
  /** Only a text of the host: a name in TRANSFORM_LABELS comes before the default one. */
  const own = (key: keyof TransformTexts): string | undefined => {
    const value = texts[key];
    return value === undefined ? undefined : tell(value, {});
  };
  return {
    say: (key, ...[places]) => tell(texts[key] ?? catalogue[key], places ?? {}),
    write,
    megabytes: (bytes) => sizes.format(bytes / (1024 * 1024)),
    transformLabel: (name) => own(`transformLabel.${name}`) ?? TRANSFORM_LABELS[name] ?? name,
    transformExample: (name) => own(`transformExample.${name}`) ?? TRANSFORM_EXAMPLES[name],
  };
}

export const ENGLISH = createLanguage();
