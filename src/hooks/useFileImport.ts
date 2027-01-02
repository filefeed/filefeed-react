import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  CreateWorkbookConfig,
  ImportedData,
} from "../types";
import { columnNamesOf } from "../utils/dataProcessing";
import { errorsHeader as errorsHeaderOf } from "../utils/errorsFile";
import type { ParseOptions } from "../utils/fileParsing";
import type { SheetPreview } from "../utils/filePreview";
import type { Language } from "../texts";

interface UseFileImportArgs {
  config: CreateWorkbookConfig;
  onImported: (data: ImportedData) => void;
  onError?: (error: { type: "import"; message: string; originalError?: unknown }) => void;
  language: Language;
}

/** An opened file: what is in it, and how it was read. The rows are not kept here. */
export interface FileSource {
  file: File;
  isCSV: boolean;
  sheets: SheetPreview[];
  /** The limits in force when the file was opened, so that every later read follows the same ones. */
  maxRows?: number;
  options: Pick<ParseOptions, "autoDetectMetadataRow" | "skipRows" | "errorsHeader" | "columnNames">;
}

export interface SourceChoice {
  sheetName?: string;
  headerRow: number;
}

export interface SourcePickerState {
  source: FileSource;
  /** The choice in use. Not set while nothing of the file is imported. */
  current?: SourceChoice;
  /** Why the picker opened by itself. Reported when the user closes it with no choice. */
  failure?: Error;
}

export function useFileImport({
  config,
  onImported,
  onError,
  language,
}: UseFileImportArgs) {
  const [isUploading, setIsUploading] = useState(false);
  const mountedRef = useRef(true);
  const onImportedRef = useRef(onImported);
  const onErrorRef = useRef(onError);
  onImportedRef.current = onImported;
  onErrorRef.current = onError;
  const languageRef = useRef(language);
  languageRef.current = language;

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const maxFileSize = config?.processing?.maxFileSize;
  const maxRows = config?.processing?.maxRows;
  const autoDetectMetadataRow = config?.processing?.autoDetectMetadataRow;
  const skipRows = config?.processing?.skipRows;
  const sheet = config?.sheets?.[0];
  const errorsHeader = useMemo(() => sheet && errorsHeaderOf(sheet, language), [sheet, language]);

  const columnNames = useMemo(() => sheet && columnNamesOf(sheet), [sheet]);

  const latestRef = useRef(0);
  /** The file behind the imported data. */
  const [source, setSource] = useState<FileSource | null>(null);
  const [picker, setPickerState] = useState<SourcePickerState | null>(null);
  // The same value, known at once: a host may keep `reset` of the ref across
  // renders, or call it from inside `onDataImported`.
  const pickerRef = useRef<SourcePickerState | null>(null);
  const setPicker = useCallback((next: SourcePickerState | null) => {
    pickerRef.current = next;
    setPickerState(next);
  }, []);

  /** Closes the picker with no choice. The error it stood in for counts from now on. */
  const closePicker = useCallback(() => {
    const open = pickerRef.current;
    if (!open) return;
    latestRef.current++;
    setIsUploading(false);
    setPicker(null);
    const { failure } = open;
    if (failure) onErrorRef.current?.({ type: "import", message: failure.message, originalError: failure });
  }, [setPicker]);
  // Leaving the importer closes the picker too. Not inside the cleanup: an
  // `onError` of the host that throws there would take the whole page down.
  useEffect(() => () => queueMicrotask(closePicker), [closePicker]);

  /** Runs one read of a file. Only the latest one counts. */
  const runRead = useCallback(async (read: (isCurrent: () => boolean) => Promise<void>) => {
    // If a second file is chosen while the first is still being read, the last one wins.
    const run = ++latestRef.current;
    const isCurrent = () => mountedRef.current && latestRef.current === run;
    try {
      setIsUploading(true);
      await read(isCurrent);
    } catch (error) {
      if (isCurrent()) {
        setPicker(null);
        onErrorRef.current?.({
          type: "import",
          message: error instanceof Error ? error.message : languageRef.current.say("fileUnreadable"),
          originalError: error,
        });
      }
    } finally {
      if (isCurrent()) {
        setIsUploading(false);
      }
    }
  }, [setPicker]);

  const handleFile = useCallback(async (file: File) => {
    const ext = file.name.toLowerCase();
    const isCSV = /\.(csv|tsv|txt)$/.test(ext);
    const isExcel = ext.endsWith(".xlsx") || ext.endsWith(".xls");
    const { say, megabytes } = languageRef.current;

    if (!isCSV && !isExcel) {
      onErrorRef.current?.({
        type: "import",
        message: say("fileUnsupported", { name: file.name }),
      });
      return;
    }

    if (maxFileSize && file.size > maxFileSize) {
      onErrorRef.current?.({
        type: "import",
        message: say("fileTooLarge", { size: megabytes(file.size), limit: megabytes(maxFileSize) }),
      });
      return;
    }

    closePicker();
    await runRead(async (isCurrent) => {
      const { readNewFile } = await import("../utils/fileParsing");
      const options = { autoDetectMetadataRow, skipRows, errorsHeader, columnNames };
      const { sheets, sheetName, data, error } = await readNewFile(file, isCSV, maxRows, {
        ...options,
        language: languageRef.current,
      });
      if (!isCurrent()) return;
      const opened: FileSource = { file, isCSV, sheets, maxRows, options };
      if (data) {
        setSource(opened);
        setPicker(null);
        onImportedRef.current(data);
      } else if (isExcel && sheets.some((s) => s.name !== sheetName)) {
        // The rows may be in another sheet, so the user chooses before this counts as an error.
        setPicker({ source: opened, failure: error });
      } else {
        throw error;
      }
    });
    // skipRows is compared by content, so an inline array does not matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [closePicker, runRead, setPicker, maxFileSize, maxRows, autoDetectMetadataRow, errorsHeader, columnNames, skipRows?.join()]);

  /** Opens the picker for the file that is imported now. */
  const changeSource = useCallback(
    (current: SourceChoice) => {
      if (source) setPicker({ source, current });
    },
    [source, setPicker]
  );

  /** Reads the file of the picker again, from another sheet or header row. */
  const chooseSource = useCallback(
    async (choice: SourceChoice) => {
      if (!pickerRef.current) return;
      const { source: opened, current } = pickerRef.current;
      if (current?.sheetName === choice.sheetName && current?.headerRow === choice.headerRow) {
        setPicker(null);
        return;
      }
      await runRead(async (isCurrent) => {
        const { parseCSV, parseExcel } = await import("../utils/fileParsing");
        const parse = opened.isCSV ? parseCSV : parseExcel;
        const data = await parse(opened.file, opened.maxRows, {
          ...opened.options,
          language: languageRef.current,
          ...choice,
        });
        if (!isCurrent()) return;
        setSource(opened);
        setPicker(null);
        onImportedRef.current(data);
      });
    },
    [runRead, setPicker]
  );

  /** Lets go of the file, for example when the user starts over. */
  const forgetFile = useCallback(() => {
    closePicker();
    setSource(null);
  }, [closePicker]);

  const triggerFilePicker = useCallback(() => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".csv,.tsv,.txt,.xlsx,.xls";
    input.onchange = async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (file) await handleFile(file);
      input.onchange = null;
    };
    input.click();
  }, [handleFile]);

  return {
    isUploading, triggerFilePicker, handleFile,
    source, picker, changeSource, chooseSource, closePicker, forgetFile,
  } as const;
}
