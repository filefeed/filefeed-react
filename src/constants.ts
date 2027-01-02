// Z-index layers used across the SDK
export const Z_INDEX = {
  LOADING_OVERLAY: 10000,
  SHEET_OVERLAY: 10000,
  SHEET_CONFIRM_MODAL: 10010,
  SELECT_COMBOBOX: 10020,
  PROGRESS_TOAST: 10050,
} as const;

// Layout dimensions
export const LAYOUT = {
  REVIEW_ROW_HEIGHT: 34,
  REVIEW_VIEWPORT_HEIGHT: 560,
  REVIEW_OVERSCAN: 6,
  REVIEW_COLUMN_WIDTH: 170,
  MANUAL_ROW_HEIGHT: 34,
  SHEET_MODAL_MAX_WIDTH: 1200,
} as const;

// Processing defaults
export const PROCESSING = {
  DEFAULT_CHUNK_SIZE: 2000,
  PROGRESS_THROTTLE_MS: 100,
} as const;

// Excel files
export const EXCEL = {
  /** The largest Excel file the importer reads, since it is held in memory as a whole. */
  MAX_FILE_MB: 50,
  /**
   * The largest table the importer writes as an Excel file: about 50,000 rows with 20 columns. The page
   * stands still while it is written, and again while it is read back, so a larger one is a CSV.
   */
  MAX_CELLS_TO_WRITE: 1_000_000,
  /**
   * The most text in such a table. A million cells with this much take about as long to write as a million
   * short ones, measured in Chrome. SheetJS needs a second more once the packed file is above 32 MB.
   */
  MAX_CHARS_TO_WRITE: 15_000_000,
} as const;
