"use client";

import React, {
  Component,
  useEffect,
  useState,
  useMemo,
  useRef,
  forwardRef,
  useImperativeHandle,
  useCallback,
} from "react";
import type { ErrorInfo } from "react";
import { Card, LoadingOverlay } from "@mantine/core";
import type { CreateWorkbookConfig, FilefeedError, FilefeedSDKProps, FilefeedWorkbookRef } from "../types";
import { Z_INDEX } from "../constants";
import { createWorkbookStore } from "../stores/workbookStore";
import type { WorkbookStore } from "../stores/workbookStore";
import type { StoreApi } from "zustand/vanilla";
import { useStore } from "zustand";

import MappingInterface from "./MappingInterface";
import { ImportStep } from "./ImportStep";
import { ReviewStep } from "./ReviewStep";
import { Notice } from "./Notice";
import type { NoticeState } from "./Notice";
import { SourcePicker, describeSource, focusWithin } from "./SourcePicker";
import { Providers } from "../provider/Providers";
import { LanguageContext, useLanguage, useLanguageOf } from "../provider/LanguageContext";

import { useManualEntry } from "../hooks/useManualEntry";
import { useFileImport } from "../hooks/useFileImport";
import { useWorkbookSubmit } from "../hooks/useWorkbookSubmit";
import {
  collectHeaderSamples,
  applyAiColumnMappings,
  getUnmappedRequiredFields,
  AI_COLUMN_CONFIDENCE_THRESHOLD,
} from "../utils/dataProcessing";
import type { AiColumnSuggestion } from "../utils/dataProcessing";
import { errorsHeader } from "../utils/errorsFile";

/** Hard cap on the AI column-mapping request; after this the local mapping stands. */
const AI_COLUMN_TIMEOUT_MS = 12_000;

// ─────────────────────────────────────────────────────────────────────
// Error Boundary — catches rendering crashes so the host app survives.
// ─────────────────────────────────────────────────────────────────────

interface ErrorBoundaryProps {
  children: React.ReactNode;
  onError?: (error: Error, errorInfo: ErrorInfo) => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

class FilefeedErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  static contextType = LanguageContext;
  declare context: React.ContextType<typeof LanguageContext>;
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error("[Filefeed] Rendering error:", error, errorInfo);
    this.props.onError?.(error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      const { say } = this.context;
      return (
        <div role="alert" style={{ padding: 32, textAlign: "center" }}>
          <p>{say("crashMessage")}</p>
          <button type="button" onClick={() => this.setState({ hasError: false })}>
            {say("crashRetry")}
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

type Step = "import" | "mapping" | "review";
type InnerProps = FilefeedSDKProps & { store: StoreApi<WorkbookStore> };

// ─────────────────────────────────────────────────────────────────────
// Inner orchestrator — owns step state, hooks, and delegates rendering
// to focused step components.
// ─────────────────────────────────────────────────────────────────────

const NO_FIELDS: never[] = [];

const FilefeedWorkbookInner = forwardRef<FilefeedWorkbookRef, InnerProps>(
  ({ config, events, theme = "light", className, store }, ref) => {
    const [activeTab, setActiveTab] = useState<Step>("import");
    const [isManualEntryMode, setIsManualEntryMode] = useState(false);
    const [notice, setNotice] = useState<NoticeState | null>(null);
    const language = useLanguage();
    const { say } = language;

    // Always the latest handlers, without re-rendering the steps when a host
    // passes a new object on every render.
    const eventsRef = useRef(events);
    eventsRef.current = events;

    // The store's copy of the config only changes when its content does.
    const activeConfig = useStore(store, (s) => s.config);
    const importedData = useStore(store, (s) => s.importedData);
    const mappingState = useStore(store, (s) => s.mappingState);
    const isLoading = useStore(store, (s) => s.isLoading);
    const aiMappingPending = useStore(store, (s) => s.aiMappingPending);
    const processingProgress = useStore(store, (s) => s.processingProgress);
    const pipelineMappings = useStore(store, (s) => s.pipelineMappings);
    const transformRegistry = useStore(store, (s) => s.transformRegistry);
    const validationRegistry = useStore(store, (s) => s.validationRegistry);
    const {
      setConfig,
      setRegistries,
      setLanguage,
      setImportedData,
      setMappingBatch,
      clearImportedData,
      setFieldMappings,
      setProcessedRows,
      processOnContinue,
      cancelProcessing,
      setAiMappingPending,
      reset: resetStore,
    } = useMemo(() => store.getState(), [store]);

    const currentSheetConfig = activeConfig.sheets[0];
    const processing = activeConfig.processing;

    const reportError = useCallback((type: FilefeedError["type"], message: string, originalError?: unknown) => {
      setNotice({ kind: "error", message });
      eventsRef.current?.onError?.({ type, message, originalError });
    }, []);

    // First of the effects, so that the others work with the new texts.
    useEffect(() => setLanguage(language), [language, setLanguage]);

    // ── Config changes ───────────────────────────────────────────────
    // Compared by content, so an inline config object does not reset anything.
    const configJson = useMemo(() => structureOf(config), [config]);
    const appliedRef = useRef({ json: configJson, t: config.transformRegistry, v: config.validationRegistry });
    useEffect(() => {
      const applied = appliedRef.current;
      const { transformRegistry: t, validationRegistry: v } = config;
      if (applied.json !== configJson) {
        setConfig(config);
        const data = store.getState().importedData;
        if (data) {
          setImportedData(data);
          setActiveTab("mapping");
        }
      } else if (applied.t !== t || applied.v !== v) {
        setRegistries(config);
      }
      appliedRef.current = { json: configJson, t, v };
    }, [config, configJson, setConfig, setRegistries, setImportedData, store]);

    useEffect(() => {
      eventsRef.current?.onStepChange?.(activeTab);
    }, [activeTab]);

    // ── Hooks ────────────────────────────────────────────────────────
    const manualContext = useMemo(
      () => ({
        dateOutputFormat: processing?.dateOutputFormat,
        dateInputOrder: processing?.dateInputOrder,
        language,
      }),
      [processing, language]
    );
    const manualEntry = useManualEntry(
      currentSheetConfig?.fields ?? NO_FIELDS,
      transformRegistry,
      validationRegistry,
      manualContext
    );
    const resetManual = manualEntry.reset;

    const {
      isUploading, triggerFilePicker, handleFile,
      source, picker, changeSource, chooseSource, closePicker, forgetFile,
    } = useFileImport({
      config: activeConfig,
      onImported: (data) => {
        setNotice(null);
        userEditedRef.current = new Set();
        setImportedData(data);
        setActiveTab("mapping");
        eventsRef.current?.onDataImported?.(data);
        if (data.metadataRow) eventsRef.current?.onMetadataRowDetected?.(data.metadataRow);
      },
      onError: (err) => reportError("import", err.message, err.originalError),
      language,
    });

    const hardResetToImport = useCallback(() => {
      const current = store.getState().config;
      forgetFile();
      resetStore();
      setConfig(current);
      setActiveTab("import");
      setIsManualEntryMode(false);
      setNotice(null);
      resetManual();
      eventsRef.current?.onReset?.();
    }, [store, resetStore, setConfig, resetManual, forgetFile]);

    const { submitRows, isSubmitting } = useWorkbookSubmit({
      chunkSize: processing?.chunkSize,
      eventsRef,
      onComplete: (count) => {
        hardResetToImport();
        setNotice({ kind: "success", message: say("submitDone", { count }) });
      },
      onError: (message, err) => reportError("submit", message, err),
      language,
    });

    const hasData = importedData !== null || manualEntry.rows.length > 0;
    useImperativeHandle(
      ref,
      () => ({
        hasData: () => hasData,
        reset: hardResetToImport,
        cancelProcessing: () => cancelProcessing(),
      }),
      [hasData, hardResetToImport, cancelProcessing]
    );

    // ── Mapping step helpers ─────────────────────────────────────────
    const userEditedRef = useRef<Set<string>>(new Set());
    const handleMappingChange = useCallback(
      (mapping: Record<string, string | null>, changedColumn?: string) => {
        if (changedColumn) userEditedRef.current.add(changedColumn);
        setMappingBatch(mapping);
        eventsRef.current?.onMappingChanged?.(mapping);
      },
      [setMappingBatch]
    );

    // ── AI column mapping (authoritative) ────────────────────────────
    // Once the local fuzzy auto-mapping has settled on a fresh import, send
    // ALL headers (plus the local mapping as a hint and a few sample values
    // per header) to the configured endpoint. Confident replies rebuild the
    // mapping from scratch, so a wrong fuzzy match such as "DOB -> Hire Date"
    // can be corrected or removed. While the request is in flight the store
    // flag `aiMappingPending` blocks Continue; it clears on completion,
    // failure or the timeout. Any failure keeps the local mapping.
    // A saved mapping that fits the file is not second-guessed, also when it
    // arrives while the request runs. The columns it does not name then have the
    // automatic match only.
    const hasSavedMapping = Boolean(
      importedData &&
        currentSheetConfig?.pipelineMappings?.fieldMappings?.some((m) => importedData.headers.includes(m.source))
    );
    const aiColumnEndpoint = hasSavedMapping ? undefined : activeConfig.aiColumnSuggestEndpoint;
    const aiColumnAttemptedRef = useRef<unknown>(null);
    const aiInflightRef = useRef<AbortController | null>(null);
    // Source columns whose target came from a confident AI reply. Drives the
    // small confidence dot in the mapping table; cleared on every new import.
    const [aiMappedSources, setAiMappedSources] = useState<string[]>([]);
    useEffect(() => {
      setAiMappedSources([]);
    }, [importedData]);

    const finishAiMapping = useCallback(
      (controller: AbortController) => {
        if (aiInflightRef.current !== controller) return;
        aiInflightRef.current = null;
        setAiMappingPending(false);
        eventsRef.current?.onAiMappingStateChange?.(false);
      },
      [setAiMappingPending]
    );

    // Leaving the file (start over, manual entry, another sheet) ends the request.
    // So does a saved mapping that fits; when it is gone again, the file can be asked about.
    // So does any new config after the user changed a match: with no saved mapping that fits, the file is matched
    // again, and the reply would go to the host app without what the user chose.
    useEffect(() => {
      const running = aiInflightRef.current;
      if (!running) return;
      if (hasSavedMapping || aiColumnAttemptedRef.current !== importedData || userEditedRef.current.size > 0) {
        aiColumnAttemptedRef.current = null;
        running.abort();
        finishAiMapping(running);
      }
    }, [configJson, importedData, hasSavedMapping, finishAiMapping]);

    useEffect(() => {
      if (!aiColumnEndpoint || !importedData || !currentSheetConfig || isLoading) return;
      if (aiColumnAttemptedRef.current === importedData) return;
      // A host that saves each change can give no saved mapping for a moment, or an empty one after the last column
      // is cleared. The reply would then bring back what the user cleared.
      if (userEditedRef.current.size > 0) return;
      aiColumnAttemptedRef.current = importedData;

      // A new import supersedes any request still running for the old one.
      if (aiInflightRef.current) {
        aiInflightRef.current.abort();
        finishAiMapping(aiInflightRef.current);
      }

      const controller = new AbortController();
      aiInflightRef.current = controller;
      setAiMappingPending(true);
      eventsRef.current?.onAiMappingStateChange?.(true);
      const timeout = setTimeout(() => {
        controller.abort();
        finishAiMapping(controller);
      }, AI_COLUMN_TIMEOUT_MS);

      const headers = importedData.headers;
      // Error messages that came back with a file are never data, so they are not sent and not mapped.
      const errors = errorsHeader(currentSheetConfig, language);
      const sentHeaders = headers.filter((h) => h !== errors);
      const localMappings: Record<string, string | null> = {};
      const current = store.getState().mappingState;
      for (const h of sentHeaders) localMappings[h] = current[h] ?? null;
      const fieldKeys = new Set(currentSheetConfig.fields.map((f) => f.key));

      (async () => {
        try {
          const res = await fetch(aiColumnEndpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: controller.signal,
            body: JSON.stringify({
              headers: sentHeaders,
              fields: currentSheetConfig.fields.map((f) => ({
                key: f.key,
                label: f.label,
                type: f.type,
                required: f.required,
                enum: f.enum,
                ...(f.alternativeNames?.length ? { alternativeNames: f.alternativeNames } : {}),
              })),
              localMappings,
              samples: collectHeaderSamples(sentHeaders, importedData.rows),
            }),
          });
          if (!res.ok) return;
          const data = (await res.json()) as { mappings?: AiColumnSuggestion[] };
          if (controller.signal.aborted) return;
          if (!Array.isArray(data.mappings)) return;
          const suggestions = data.mappings.filter((s) => s?.source !== errors);
          if (suggestions.length === 0) return;
          // Still the same import? (the user may have started over meanwhile)
          if (store.getState().importedData !== importedData) return;

          // Base on the mapping as it is now, so edits made while waiting survive
          // where the AI has no confident opinion.
          const base = store.getState().mappingState;
          const local: Record<string, string | null> = {};
          for (const h of headers) local[h] = base[h] ?? null;
          const next = applyAiColumnMappings(
            headers,
            local,
            suggestions,
            fieldKeys,
            AI_COLUMN_CONFIDENCE_THRESHOLD,
            userEditedRef.current
          );
          setMappingBatch(next);
          setAiMappedSources(
            suggestions
              .filter(
                (s) =>
                  s &&
                  !userEditedRef.current.has(s.source) &&
                  typeof s.source === "string" &&
                  s.target &&
                  typeof s.confidence === "number" &&
                  s.confidence >= AI_COLUMN_CONFIDENCE_THRESHOLD &&
                  next[s.source] === s.target
              )
              .map((s) => s.source)
          );
          eventsRef.current?.onMappingChanged?.(next);
        } catch (err) {
          if (!controller.signal.aborted) {
            console.warn("[Filefeed] AI column mapping failed; keeping local mapping.", err);
          }
        } finally {
          clearTimeout(timeout);
          finishAiMapping(controller);
        }
      })();
    }, [aiColumnEndpoint, importedData, currentSheetConfig, isLoading, setMappingBatch, setAiMappingPending, finishAiMapping, store, language]);

    // Abort a pending AI request when the workbook unmounts.
    useEffect(
      () => () => {
        aiInflightRef.current?.abort();
        aiInflightRef.current = null;
      },
      []
    );

    const allowUnmappedRequired = Boolean(processing?.allowUnmappedRequired);
    const allowInvalidRows = Boolean(processing?.allowInvalidRows);

    const canProceedToReview = useMemo(() => {
      const mappings = pipelineMappings?.fieldMappings ?? [];
      if (!currentSheetConfig || mappings.length === 0) return false;
      return allowUnmappedRequired || getUnmappedRequiredFields(currentSheetConfig.fields, mappings).length === 0;
    }, [currentSheetConfig, pipelineMappings, allowUnmappedRequired]);

    const isChunkingPlanned = Boolean(processing?.chunkSize && processing.chunkSize > 0);

    const handleContinueToReview = useCallback(async () => {
      setNotice(null);
      const run = async () => {
        try {
          const finished = await processOnContinue();
          if (finished) eventsRef.current?.onValidationComplete?.(store.getState().validationErrors);
          return finished;
        } catch (err) {
          reportError("processing", err instanceof Error ? err.message : say("fileNotProcessed"), err);
          return false;
        }
      };
      if (isChunkingPlanned) {
        setActiveTab("review");
        if (!(await run()) && !store.getState().isLoading) setActiveTab((t) => (t === "review" ? "mapping" : t));
      } else if (await run()) {
        setActiveTab("review");
      }
    }, [isChunkingPlanned, processOnContinue, reportError, store, say]);

    // ── Submit handlers ──────────────────────────────────────────────
    const submit = useCallback(
      (rows: Parameters<typeof submitRows>[0]) => {
        if (!allowInvalidRows && rows.some((r) => !r.isValid)) return;
        setNotice(null);
        void submitRows(rows);
      },
      [allowInvalidRows, submitRows]
    );

    const handleBackToMapping = useCallback(() => {
      cancelProcessing();
      setProcessedRows([]);
      setNotice(null);
      setActiveTab("mapping");
    }, [cancelProcessing, setProcessedRows]);

    const handleStartManualEntry = useCallback(() => {
      setNotice(null);
      setIsManualEntryMode(true);
      forgetFile();
      clearImportedData();
    }, [clearImportedData, forgetFile]);

    // ── Sheet and header row ─────────────────────────────────────────
    const stepRef = useRef<HTMLDivElement | null>(null);
    const pickerWasOpen = useRef(false);
    const isPickerOpen = picker !== null;
    useEffect(() => {
      if (pickerWasOpen.current && !isPickerOpen) {
        const step = stepRef.current;
        focusWithin(step?.querySelector<HTMLElement>('[data-ff-part="source-change"]') ?? step);
      }
      pickerWasOpen.current = isPickerOpen;
    }, [isPickerOpen]);

    const headerRow = importedData?.headerRow;
    const handleChangeSource = useCallback(() => {
      if (headerRow !== undefined) changeSource({ sheetName: importedData?.sheetName, headerRow });
    }, [changeSource, headerRow, importedData?.sheetName]);

    const percent = Math.max(0, Math.min(100, Math.round((processingProgress || 0) * 100)));
    if (!currentSheetConfig) return null;

    return (
      <div
        className={`filefeed-workbook ${className || ""}`}
        data-theme={theme}
        role="region"
        aria-label={say("importerLabel")}
        style={{ position: "relative" }}
      >
        <LoadingOverlay
          visible={isLoading && !(activeTab === "review" && isChunkingPlanned)}
          zIndex={Z_INDEX.LOADING_OVERLAY}
          overlayProps={{ color: "var(--ff-bg)", backgroundOpacity: 0.6 }}
          loaderProps={{ color: "var(--ff-text)" }}
        />

        <Card padding="md" radius="md" withBorder className="ff-card">
          {picker ? (
            <SourcePicker {...picker} isReading={isUploading} onChoose={chooseSource} onClose={closePicker} />
          ) : null}
          {notice && !picker ? <Notice notice={notice} onClose={() => setNotice(null)} /> : null}
          {/* The step stays mounted under the picker, so that closing it changes nothing. */}
          <div ref={stepRef} tabIndex={-1} style={{ outline: "none", display: picker ? "none" : "flex", flexDirection: "column" }}>
            {activeTab === "mapping" && importedData ? (
              <MappingInterface
                // Another sheet or header row starts the step again, like a new file.
                key={`${importedData.headerRow} ${importedData.sheetName}`}
                importedHeaders={importedData.headers}
                fields={currentSheetConfig.fields}
                mapping={mappingState}
                onMappingChange={handleMappingChange}
                importedData={importedData}
                onBack={hardResetToImport}
                onContinue={handleContinueToReview}
                fieldMappings={pipelineMappings?.fieldMappings}
                onFieldMappingsChange={setFieldMappings}
                transformRegistry={transformRegistry}
                isProcessing={isLoading}
                canContinue={canProceedToReview}
                aiMappingPending={aiMappingPending}
                allowUnmappedRequired={allowUnmappedRequired}
                aiMappedSources={aiMappedSources}
                sourceSummary={source ? describeSource(source, importedData, language) : undefined}
                onChangeSource={handleChangeSource}
              />
            ) : activeTab === "review" && importedData ? (
              <ReviewStep
                store={store}
                sheetConfig={currentSheetConfig}
                onSubmit={() => submit(store.getState().processedData)}
                onBack={handleBackToMapping}
                isSubmitting={isSubmitting}
                allowInvalidRows={allowInvalidRows}
              />
            ) : (
              <ImportStep
                sheetConfig={currentSheetConfig}
                isManualEntryMode={isManualEntryMode}
                onStartManualEntry={handleStartManualEntry}
                onBack={hardResetToImport}
                onSubmit={() => submit(manualEntry.rows)}
                isUploading={isUploading}
                isSubmitting={isSubmitting}
                allowInvalidRows={allowInvalidRows}
                triggerFilePicker={triggerFilePicker}
                handleFile={handleFile}
                offersTemplate={processing?.templateDownload !== false && !processing?.skipRows?.length}
                manualEntry={manualEntry}
              />
            )}
          </div>
        </Card>

        {isLoading && isChunkingPlanned && activeTab === "review" && (
          <div
            role="status"
            style={{
              position: "absolute",
              left: "50%",
              bottom: 16,
              transform: "translateX(-50%)",
              background: "var(--ff-primary)",
              color: "var(--ff-primary-text)",
              padding: "8px 14px",
              borderRadius: 8,
              fontSize: 12.5,
              fontWeight: 600,
              zIndex: Z_INDEX.PROGRESS_TOAST,
            }}
          >
            {say("reviewProgress", { percent })}
          </div>
        )}
      </div>
    );
  }
);

/** The part of the config that is data. Functions are compared by reference instead. */
function structureOf({ transformRegistry: _t, validationRegistry: _v, ...rest }: CreateWorkbookConfig): string {
  return JSON.stringify(rest);
}

/** Labels are optional in plain JavaScript; the field key is a readable fallback. */
function withLabels(config: CreateWorkbookConfig): CreateWorkbookConfig {
  return {
    ...config,
    sheets: (config.sheets ?? []).map((s) => ({
      ...s,
      fields: (s.fields ?? []).map((f) => (f.label ? f : { ...f, label: f.key })),
    })),
  };
}

// ─────────────────────────────────────────────────────────────────────
// Public wrapper: one store per instance, so several importers can share a page.
// ─────────────────────────────────────────────────────────────────────

FilefeedWorkbookInner.displayName = "FilefeedWorkbookInner";

const FilefeedWorkbook = forwardRef<FilefeedWorkbookRef, FilefeedSDKProps>(
  (props, ref) => {
    const config = useMemo(() => withLabels(props.config), [props.config]);
    const language = useLanguageOf(props);
    const [store] = useState<StoreApi<WorkbookStore>>(() => {
      const created = createWorkbookStore();
      created.getState().setLanguage(language);
      created.getState().setConfig(config);
      return created;
    });
    const handleBoundaryError = useCallback((err: Error) => {
      props.events?.onError?.({ type: "processing", message: err.message, originalError: err });
    }, [props.events]);
    return (
      <LanguageContext.Provider value={language}>
        <FilefeedErrorBoundary onError={handleBoundaryError}>
          <Providers colorScheme={props.theme}>
            <FilefeedWorkbookInner ref={ref} {...props} config={config} store={store} />
          </Providers>
        </FilefeedErrorBoundary>
      </LanguageContext.Provider>
    );
  }
);

export default FilefeedWorkbook;
FilefeedWorkbook.displayName = "FilefeedWorkbook";
