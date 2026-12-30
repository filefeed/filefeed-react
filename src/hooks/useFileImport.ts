import { useCallback, useEffect, useRef, useState } from "react";
import type {
  CreateWorkbookConfig,
  ImportedData,
} from "../types";

interface UseFileImportArgs {
  config: CreateWorkbookConfig;
  onImported: (data: ImportedData) => void;
  onError?: (error: { type: "import"; message: string; originalError?: unknown }) => void;
}

export function useFileImport({
  config,
  onImported,
  onError,
}: UseFileImportArgs) {
  const [isUploading, setIsUploading] = useState(false);
  const mountedRef = useRef(true);
  const onImportedRef = useRef(onImported);
  const onErrorRef = useRef(onError);
  onImportedRef.current = onImported;
  onErrorRef.current = onError;

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const maxFileSize = config?.processing?.maxFileSize;
  const maxRows = config?.processing?.maxRows;
  const autoDetectMetadataRow = config?.processing?.autoDetectMetadataRow;
  const skipRows = config?.processing?.skipRows;

  const latestRef = useRef(0);

  const handleFile = useCallback(async (file: File) => {
    // If a second file is chosen while the first is still being read, the last one wins.
    const run = ++latestRef.current;
    const isCurrent = () => mountedRef.current && latestRef.current === run;
    const ext = file.name.toLowerCase();
    const isCSV = /\.(csv|tsv|txt)$/.test(ext);
    const isExcel = ext.endsWith(".xlsx") || ext.endsWith(".xls");

    if (!isCSV && !isExcel) {
      onErrorRef.current?.({
        type: "import",
        message: `"${file.name}" is not a supported file. Use .csv, .tsv, .txt, .xlsx or .xls.`,
      });
      return;
    }

    if (maxFileSize && file.size > maxFileSize) {
      const sizeMB = (maxFileSize / (1024 * 1024)).toFixed(1);
      onErrorRef.current?.({
        type: "import",
        message: `The file is ${(file.size / (1024 * 1024)).toFixed(1)} MB. The limit is ${sizeMB} MB.`,
      });
      return;
    }

    try {
      setIsUploading(true);
      const { parseCSV, parseExcel } = await import("../utils/fileParsing");
      const parseOptions = { autoDetectMetadataRow, skipRows };
      const data = isCSV
        ? await parseCSV(file, maxRows, parseOptions)
        : await parseExcel(file, maxRows, parseOptions);
      if (isCurrent()) {
        onImportedRef.current(data);
      }
    } catch (error) {
      if (isCurrent()) {
        onErrorRef.current?.({
          type: "import",
          message: error instanceof Error ? error.message : "The file could not be read.",
          originalError: error,
        });
      }
    } finally {
      if (isCurrent()) {
        setIsUploading(false);
      }
    }
    // skipRows is compared by content, so an inline array does not matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [maxFileSize, maxRows, autoDetectMetadataRow, skipRows?.join()]);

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

  return { isUploading, triggerFilePicker, handleFile } as const;
}
