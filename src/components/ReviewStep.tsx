"use client";

import React, { useState, useMemo, useRef, useEffect, useCallback } from "react";
import { Box, Button, Checkbox, Divider, Group, Loader, Popover, Select, Stack, Text, VisuallyHidden } from "@mantine/core";
import { IconTrash, IconSparkles, IconAlertTriangle, IconChevronDown } from "@tabler/icons-react";
import { useStore } from "zustand";
import type { StoreApi } from "zustand/vanilla";
import { ReviewFilterBar } from "./ReviewFilterBar";
import { FindReplacePanel } from "./FindReplacePanel";
import { focusWithin } from "./SourcePicker";
import { CellError, SelectArrow, inputModeFor, optionsFor } from "./ImportStep";
import type { RowFilter } from "../hooks/useManualEntry";
import type { WorkbookStore } from "../stores/workbookStore";
import type { SheetConfig, FieldConfig, DataRow } from "../types";
import { LAYOUT, Z_INDEX } from "../constants";
import { useLanguage } from "../provider/LanguageContext";
import {
  extractInvalidEnumValuesFromProcessed,
  suggestValueMapping,
  type UniqueValueBucket,
  type ValueMappingSuggestion,
} from "../utils/valueMapping";
import { cellText } from "../utils/findReplace";
import { downloadTable } from "../utils/csvFile";
import { errorRowsTable } from "../utils/errorsFile";

const LINE = "1px solid var(--ff-border)";
const ROW_H = LAYOUT.REVIEW_ROW_HEIGHT;
const AI_TIMEOUT_MS = 20_000;
/** Local and AI suggestions below this are only offered one by one. */
const BULK_CONFIDENCE = 0.85;

// Select must render its dropdown inside the popover's own DOM tree —
// otherwise Mantine Popover's closeOnClickOutside fires when the user clicks
// an option (which is rendered in a separate portal), dismissing the popover
// before Select's onChange can register the new value.
const popoverComboboxProps = { withinPortal: false } as const;

// ── Enum cell popover ────────────────────────────────────────────────

interface EnumCellPopoverProps {
  field: FieldConfig;
  rawValue: string;
  occurrences: number;
  suggestion: ValueMappingSuggestion | null;
  disabled?: boolean;
  onApply: (target: string, applyToAll: boolean) => void;
}

function EnumCellPopover({ field, rawValue, occurrences, suggestion, disabled, onApply }: EnumCellPopoverProps) {
  const [opened, setOpened] = useState(false);
  const [selected, setSelected] = useState<string | null>(suggestion?.target ?? null);
  const [applyToAll, setApplyToAll] = useState(occurrences > 1);
  const { say } = useLanguage();

  useEffect(() => {
    if (opened) {
      setSelected(suggestion?.target ?? null);
      setApplyToAll(occurrences > 1);
    }
  }, [opened, suggestion?.target, occurrences]);

  const enumOptions = useMemo(
    () => (field.enum || []).map((e) => ({ value: e, label: e })),
    [field.enum]
  );

  const handleApply = () => {
    if (!selected) return;
    onApply(selected, applyToAll);
    setOpened(false);
  };

  return (
    <Popover
      opened={opened}
      onChange={setOpened}
      position="bottom-start"
      withArrow
      shadow="md"
      width={320}
      withinPortal
      zIndex={Z_INDEX.SELECT_COMBOBOX}
    >
      <Popover.Target>
        <button
          type="button"
          className="ff-cell"
          disabled={disabled}
          aria-label={say("enumCell", { label: field.label, value: rawValue })}
          onClick={() => setOpened((o) => !o)}
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            cursor: "pointer",
            color: "var(--ff-warning)",
            fontWeight: 500,
          }}
          title={say("enumAllowed", { values: (field.enum ?? []).join(say("separator")) })}
        >
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, overflow: "hidden" }}>
            <IconAlertTriangle size={12} />
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{rawValue}</span>
          </span>
          <IconChevronDown size={12} style={{ flexShrink: 0, opacity: 0.6 }} />
        </button>
      </Popover.Target>
      <Popover.Dropdown p="md" className="ff-dropdown">
        <Stack gap="sm">
          <Box>
            <Text size="xs" c="var(--ff-text-muted)">
              {field.label}
            </Text>
            <Group gap={6} mt={4} wrap="nowrap">
              <Text size="sm" fw={600} style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {rawValue}
              </Text>
            </Group>
          </Box>

          <Select
            label={say("enumReplace")}
            value={selected}
            onChange={setSelected}
            data={enumOptions}
            placeholder={say("enumChoose")}
            classNames={{ input: "ff-input", dropdown: "ff-dropdown" }}
            comboboxProps={popoverComboboxProps}
            size="sm"
            allowDeselect={false}
          />

          {occurrences > 1 && (
            <Checkbox
              label={say("enumReplaceAll", { count: occurrences })}
              checked={applyToAll}
              onChange={(e) => setApplyToAll(e.currentTarget.checked)}
              size="sm"
            />
          )}

          <Group justify="flex-end" gap="xs">
            <Button size="xs" className="ff-btn-secondary" onClick={() => setOpened(false)}>
              {say("enumCancel")}
            </Button>
            <Button size="xs" className="ff-btn-primary" onClick={handleApply} disabled={!selected}>
              {say("enumConfirm")}
            </Button>
          </Group>
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}

// ── Cells ────────────────────────────────────────────────────────────

interface TextCellProps {
  field: FieldConfig;
  rowId: string;
  value: string;
  error?: string;
  readOnly: boolean;
  onCommit: (rowId: string, fieldKey: string, value: string) => void;
}

/**
 * Keeps typing local and saves on blur or Enter. Validation of a large file
 * then runs once per edit instead of once per keystroke, and a half-typed date
 * or number is never converted.
 */
function TextCell({ field, rowId, value, error, readOnly, onCommit }: TextCellProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const draftRef = useRef<string | null>(null);
  const update = (next: string | null) => {
    draftRef.current = next;
    setDraft(next);
  };
  const commit = useCallback(() => {
    const next = draftRef.current;
    if (next === null) return;
    draftRef.current = null;
    setDraft(null);
    onCommit(rowId, field.key, next);
  }, [onCommit, rowId, field.key]);

  // The row can scroll out of the rendered window while it is being edited.
  const commitRef = useRef(commit);
  commitRef.current = commit;
  useEffect(() => () => commitRef.current(), []);

  return (
    <>
      <input
        type="text"
        className="ff-cell"
        inputMode={inputModeFor(field)}
        value={draft ?? value}
        readOnly={readOnly}
        aria-label={field.label}
        aria-invalid={error ? true : undefined}
        onChange={(e) => update(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
          else if (e.key === "Escape" && draftRef.current !== null) {
            e.stopPropagation();
            update(null);
          }
        }}
      />
      {error ? <CellError message={error} /> : null}
    </>
  );
}

interface ReviewRowProps {
  row: DataRow;
  columns: FieldConfig[];
  readOnly: boolean;
  invalidEnumCounts: Map<string, Map<string, number>>;
  updateRowData: (rowId: string, fieldKey: string, value: unknown) => void;
  bulkApplyValueMappings: (m: Record<string, Record<string, string>>) => void;
  deleteRow: (rowId: string) => void;
  onEditStart: (rowId: string) => void;
  resolveSuggestion: (fieldKey: string, source: string, enumValues: string[]) => ValueMappingSuggestion;
}

const ReviewRow = React.memo(function ReviewRow({
  row, columns, readOnly, invalidEnumCounts, updateRowData, bulkApplyValueMappings, deleteRow, onEditStart, resolveSuggestion,
}: ReviewRowProps) {
  const { say } = useLanguage();
  return (
    <tr onFocus={() => onEditStart(row.id)} data-ff-row={row.id} data-ff-valid={row.isValid}>
      {columns.map((field) => {
        const value = cellText(row.data[field.key]);
        const error = row.errors.find((e) => e.field === field.key)?.message;
        const options = optionsFor(field, say);
        const wrongEnum = field.type === "enum" && Boolean(options) && value !== "" && !options!.some((o) => o.value === value);
        return (
          <td
            key={field.key}
            style={{
              position: "relative",
              height: ROW_H,
              padding: 0,
              borderBottom: LINE,
              borderRight: LINE,
              backgroundColor: wrongEnum ? "var(--ff-warning-bg)" : error ? "var(--ff-error-bg)" : undefined,
            }}
          >
            {wrongEnum ? (
              <EnumCellPopover
                field={field}
                rawValue={value}
                disabled={readOnly}
                occurrences={invalidEnumCounts.get(field.key)?.get(value) ?? 1}
                suggestion={resolveSuggestion(field.key, value, field.enum!)}
                onApply={(target, applyToAll) => {
                  if (applyToAll) bulkApplyValueMappings({ [field.key]: { [value]: target } });
                  else updateRowData(row.id, field.key, target);
                }}
              />
            ) : options ? (
              <>
                <select
                  className="ff-cell"
                  value={value}
                  disabled={readOnly}
                  aria-label={field.label}
                  aria-invalid={error ? true : undefined}
                  onChange={(e) => updateRowData(row.id, field.key, e.target.value)}
                >
                  <option value=""></option>
                  {value && !options.some((o) => o.value === value) ? <option value={value}>{value}</option> : null}
                  {options.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
                <SelectArrow />
                {error ? <CellError message={error} right={24} /> : null}
              </>
            ) : (
              <TextCell
                field={field}
                rowId={row.id}
                value={value}
                error={error}
                readOnly={readOnly}
                onCommit={updateRowData}
              />
            )}
          </td>
        );
      })}
      <td style={{ height: ROW_H, padding: 0, borderBottom: LINE, textAlign: "center" }}>
        <button
          type="button"
          disabled={readOnly}
          aria-label={say("reviewDeleteRow")}
          title={say("reviewDeleteRow")}
          onClick={() => deleteRow(row.id)}
          style={{
            display: "inline-flex",
            padding: 6,
            border: 0,
            background: "none",
            cursor: readOnly ? "default" : "pointer",
            color: "var(--ff-text-muted)",
          }}
        >
          <IconTrash size={15} aria-hidden="true" />
        </button>
      </td>
    </tr>
  );
});

// ── Values that are not allowed ──────────────────────────────────────

function ValueMappingBar({
  count, columnCount, bulkCount, aiLoading, disabled, onApplyAll,
}: {
  count: number;
  columnCount: number;
  bulkCount: number;
  aiLoading: boolean;
  disabled: boolean;
  onApplyAll: () => void;
}) {
  const { say } = useLanguage();
  if (count === 0) return null;
  return (
    <Group
      mb="sm"
      p="sm"
      gap="sm"
      justify="space-between"
      data-ff-part="value-mapping-bar"
      style={{ background: "var(--ff-warning-bg)", border: "1px solid var(--ff-warning-border)", borderRadius: 8 }}
    >
      <Group gap="xs" style={{ flex: "1 1 260px" }}>
        <IconAlertTriangle size={16} aria-hidden="true" style={{ color: "var(--ff-warning)" }} />
        <Text size="sm" c="var(--ff-warning)">
          {say("enumProblem", { count, columns: columnCount })}
        </Text>
        {aiLoading ? <Loader size={14} color="var(--ff-warning)" aria-label={say("enumLoading")} /> : null}
      </Group>
      {bulkCount > 0 ? (
        <Button
          size="xs"
          className="ff-btn-primary"
          leftSection={<IconSparkles size={14} />}
          onClick={onApplyAll}
          disabled={disabled || aiLoading}
        >
          {say("enumApply", { count: bulkCount })}
        </Button>
      ) : null}
    </Group>
  );
}

// ── AI suggestion fetcher ─────────────────────────────────────────────

interface AiMappingResult {
  source: string;
  target: string | null;
  confidence: number;
  reason?: string;
}

async function fetchAiSuggestions(
  endpoint: string,
  buckets: UniqueValueBucket[],
  signal: AbortSignal
): Promise<Map<string, Map<string, AiMappingResult>>> {
  const out = new Map<string, Map<string, AiMappingResult>>();
  if (buckets.length === 0) return out;
  try {
    const payload = {
      buckets: buckets.map((b) => ({
        fieldKey: b.fieldKey,
        fieldLabel: b.fieldLabel,
        sourceValues: b.values.map((v) => v.value),
        targetEnum: b.enumValues,
      })),
    };
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal,
    });
    if (!res.ok) return out;
    const data = (await res.json()) as { results?: Array<{ fieldKey: string; mappings?: AiMappingResult[] }> };
    for (const r of data.results ?? []) {
      const inner = new Map<string, AiMappingResult>();
      for (const m of r.mappings ?? []) {
        // A suggestion outside the allowed values would only create a new error.
        const allowed = buckets.find((b) => b.fieldKey === r.fieldKey)?.enumValues;
        if (typeof m.source === "string" && m.target && allowed?.includes(m.target)) {
          inner.set(m.source, m);
        }
      }
      if (inner.size > 0) out.set(r.fieldKey, inner);
    }
  } catch (err) {
    if (!signal.aborted) {
      console.warn("[Filefeed] AI value suggestions failed; using local matching.", err);
    }
  }
  return out;
}

// ── Review step ──────────────────────────────────────────────────────

export interface ReviewStepProps {
  store: StoreApi<WorkbookStore>;
  sheetConfig: SheetConfig;
  onSubmit: () => void;
  onBack: () => void;
  isSubmitting: boolean;
  allowInvalidRows: boolean;
}

export function ReviewStep({ store, sheetConfig, onSubmit, onBack, isSubmitting, allowInvalidRows }: ReviewStepProps) {
  const processedData = useStore(store, (s) => s.processedData);
  const mappingState = useStore(store, (s) => s.mappingState);
  const isLoading = useStore(store, (s) => s.isLoading);
  const updateRowData = useStore(store, (s) => s.updateRowData);
  const deleteRow = useStore(store, (s) => s.deleteRow);
  const deleteInvalidRows = useStore(store, (s) => s.deleteInvalidRows);
  const bulkApplyValueMappings = useStore(store, (s) => s.bulkApplyValueMappings);
  const aiSuggestEndpoint = useStore(store, (s) => s.config.aiSuggestEndpoint);

  const language = useLanguage();
  const { say } = language;
  const [filter, setFilter] = useState<RowFilter>("all");
  /** Stays in the list while it is being edited, even once it no longer fits the filter. */
  const [editingRowId, setEditingRowId] = useState<string | null>(null);
  const readOnly = isLoading || isSubmitting;
  const [isReplacing, setIsReplacing] = useState(false);
  const replaceButtonRef = useRef<HTMLButtonElement | null>(null);

  // Mapped fields, plus required ones the file did not have, so that every
  // error on a row has a cell where it can be seen and fixed.
  const columns = useMemo(() => {
    const mapped = new Set(Object.values(mappingState));
    return sheetConfig.fields.filter((f) => mapped.has(f.key) || f.required);
  }, [mappingState, sheetConfig.fields]);

  const counts = useMemo(() => {
    let valid = 0;
    for (const r of processedData) if (r.isValid) valid++;
    return { all: processedData.length, valid, invalid: processedData.length - valid };
  }, [processedData]);

  const rows = useMemo(() => {
    if (filter === "all") return processedData;
    const wantValid = filter === "valid";
    return processedData.filter((r) => r.isValid === wantValid || r.id === editingRowId);
  }, [processedData, filter, editingRowId]);

  // ── Values outside the allowed list ──
  const enumBuckets = useMemo(
    () => (isLoading ? [] : extractInvalidEnumValuesFromProcessed(processedData, sheetConfig.fields)),
    [isLoading, processedData, sheetConfig.fields]
  );
  const invalidEnumCounts = useMemo(
    () => new Map(enumBuckets.map((b) => [b.fieldKey, new Map(b.values.map((v) => [v.value, v.count]))])),
    [enumBuckets]
  );
  const { suggestions, aiLoading } = useAiSuggestions(aiSuggestEndpoint, enumBuckets);

  const resolveSuggestion = useCallback(
    (fieldKey: string, source: string, enumValues: string[]): ValueMappingSuggestion => {
      const ai = suggestions.get(fieldKey)?.get(source);
      if (ai?.target) return { source, target: ai.target, confidence: ai.confidence, reason: "ai" };
      return suggestValueMapping(source, enumValues);
    },
    [suggestions]
  );

  const bulk = useMemo(() => {
    const mappings: Record<string, Record<string, string>> = {};
    let count = 0;
    for (const b of enumBuckets) {
      for (const v of b.values) {
        const s = resolveSuggestion(b.fieldKey, v.value, b.enumValues);
        if (!s.target || s.confidence < BULK_CONFIDENCE) continue;
        (mappings[b.fieldKey] ??= {})[v.value] = s.target;
        count++;
      }
    }
    return { mappings, count };
  }, [enumBuckets, resolveSuggestion]);

  // ── Virtualization ──
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState<number>(LAYOUT.REVIEW_VIEWPORT_HEIGHT);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setViewportHeight(el.clientHeight || LAYOUT.REVIEW_VIEWPORT_HEIGHT));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const firstVisible = Math.min(Math.floor(scrollTop / ROW_H), Math.max(0, rows.length - 1));
  const start = Math.max(0, firstVisible - LAYOUT.REVIEW_OVERSCAN);
  const end = Math.min(rows.length, firstVisible + Math.ceil(viewportHeight / ROW_H) + LAYOUT.REVIEW_OVERSCAN);

  const downloadInvalidRows = () => {
    const { processedData: latest, config } = store.getState();
    void downloadTable(
      errorRowsTable(latest, sheetConfig, columns, config.processing, language),
      sheetConfig,
      say("errorsFileName", { slug: sheetConfig.slug })
    );
  };

  const blocked = counts.invalid > 0 && !allowInvalidRows;

  return (
    <div data-ff-part="review-step">
      <Group justify="space-between" align="center" gap="sm">
        <Text size="sm" fw={600}>{say("reviewTitle")}</Text>
        <Group gap="xs">
          <ReviewFilterBar
            counts={counts}
            selected={filter}
            onSelect={(f) => {
              setEditingRowId(null);
              setFilter(f);
              if (viewportRef.current) viewportRef.current.scrollTop = 0;
              setScrollTop(0);
            }}
            isLoading={isLoading}
          />
          <Button
            ref={replaceButtonRef}
            size="xs"
            className="ff-btn-secondary"
            aria-expanded={isReplacing}
            onClick={() => setIsReplacing((open) => !open)}
            disabled={readOnly}
          >
            {say("reviewReplace")}
          </Button>
          {counts.invalid > 0 ? (
            <Button size="xs" className="ff-btn-secondary" onClick={downloadInvalidRows} disabled={readOnly}>
              {say("reviewDownload")}
            </Button>
          ) : null}
          {counts.invalid > 0 && !isLoading ? (
            <Button size="xs" className="ff-btn-danger" onClick={deleteInvalidRows} disabled={readOnly}>
              {say("reviewDelete", { count: counts.invalid })}
            </Button>
          ) : null}
          <Button size="xs" className="ff-btn-secondary" onClick={onBack} disabled={isSubmitting}>
            {say("reviewBack")}
          </Button>
          <Button
            size="xs"
            className="ff-btn-primary"
            onClick={onSubmit}
            loading={isSubmitting}
            disabled={isLoading || counts.all === 0 || blocked}
          >
            {counts.all === 0 || isLoading ? say("reviewSubmit") : say("reviewSubmitRows", { count: counts.all })}
          </Button>
        </Group>
      </Group>

      <Divider my="sm" color="var(--ff-border)" />

      {isReplacing ? (
        <FindReplacePanel
          store={store}
          columns={columns}
          disabled={readOnly}
          onClose={() => {
            setIsReplacing(false);
            focusWithin(replaceButtonRef.current);
          }}
        />
      ) : null}

      {blocked && !isLoading ? (
        <Text size="sm" c="var(--ff-text-secondary)" mb="sm" role="status" data-ff-part="submit-blocked">
          {say("reviewBlocked", { count: counts.invalid })}
        </Text>
      ) : null}

      <ValueMappingBar
        count={enumBuckets.reduce((n, b) => n + b.values.length, 0)}
        columnCount={enumBuckets.length}
        bulkCount={bulk.count}
        aiLoading={aiLoading}
        disabled={readOnly}
        onApplyAll={() => bulkApplyValueMappings(bulk.mappings)}
      />

      <div
        ref={viewportRef}
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
        onBlur={(e) => {
          const next = e.relatedTarget as Node | null;
          // Focus going to a popup of this row (or nowhere yet) is not the end of the edit.
          if (next && !e.currentTarget.contains(next)) setEditingRowId(null);
        }}
        style={{ maxHeight: LAYOUT.REVIEW_VIEWPORT_HEIGHT, overflow: "auto", border: LINE, borderRadius: 8 }}
      >
        <table
          aria-label={say("reviewTable")}
          aria-rowcount={rows.length}
          style={{
            width: "100%",
            minWidth: columns.length * LAYOUT.REVIEW_COLUMN_WIDTH + 48,
            tableLayout: "fixed",
            borderCollapse: "separate",
            borderSpacing: 0,
          }}
        >
          <colgroup>
            {columns.map((f) => <col key={f.key} />)}
            <col style={{ width: 48 }} />
          </colgroup>
          <thead>
            <tr>
              {columns.map((f) => (
                <th key={f.key} scope="col" title={f.description ?? f.label} style={HEAD_CELL}>
                  {f.label}
                  {f.required ? <span style={{ color: "var(--ff-error)" }}> *</span> : null}
                </th>
              ))}
              <th scope="col" style={{ ...HEAD_CELL, borderRight: 0 }}>
                <VisuallyHidden>{say("reviewActionsHead")}</VisuallyHidden>
              </th>
            </tr>
          </thead>
          <tbody>
            {start > 0 ? <Spacer height={start * ROW_H} span={columns.length + 1} /> : null}
            {rows.slice(start, end).map((row) => (
              <ReviewRow
                key={row.id}
                row={row}
                columns={columns}
                readOnly={readOnly}
                invalidEnumCounts={invalidEnumCounts}
                updateRowData={updateRowData}
                bulkApplyValueMappings={bulkApplyValueMappings}
                deleteRow={deleteRow}
                onEditStart={setEditingRowId}
                resolveSuggestion={resolveSuggestion}
              />
            ))}
            {end < rows.length ? <Spacer height={(rows.length - end) * ROW_H} span={columns.length + 1} /> : null}
            {rows.length === 0 && !isLoading ? (
              <tr>
                <td colSpan={columns.length + 1} style={{ padding: "28px 12px", textAlign: "center", color: "var(--ff-text-muted)" }}>
                  {say(filter === "invalid" ? "reviewNoInvalidRows" : filter === "valid" ? "reviewNoValidRows" : "reviewNoRows")}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const HEAD_CELL: React.CSSProperties = {
  position: "sticky",
  top: 0,
  zIndex: 3,
  height: 36,
  padding: "0 10px",
  textAlign: "left",
  fontSize: 12,
  fontWeight: 600,
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
  backgroundColor: "var(--ff-bg-subtle)",
  borderBottom: LINE,
  borderRight: LINE,
};

function Spacer({ height, span }: { height: number; span: number }) {
  return (
    <tr aria-hidden="true">
      <td colSpan={span} style={{ height, padding: 0, border: 0 }} />
    </tr>
  );
}

/** Asks the endpoint once per distinct set of values, and never waits longer than the timeout. */
function useAiSuggestions(endpoint: string | undefined, buckets: UniqueValueBucket[]) {
  const [suggestions, setSuggestions] = useState<Map<string, Map<string, AiMappingResult>>>(new Map());
  const [aiLoading, setAiLoading] = useState(false);
  const askedRef = useRef(new Set<string>());
  const controllerRef = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      controllerRef.current?.abort();
      // Strict Mode unmounts and mounts again; the second mount has to ask again.
      askedRef.current.clear();
    },
    []
  );

  useEffect(() => {
    if (!endpoint) return;
    // Only ask about values not asked about before; fixing one must not repeat the rest.
    const fresh = buckets
      .map((b) => ({ ...b, values: b.values.filter((v) => !askedRef.current.has(`${b.fieldKey}\u0000${v.value}`)) }))
      .filter((b) => b.values.length > 0);
    if (fresh.length === 0) return;
    for (const b of fresh) for (const v of b.values) askedRef.current.add(`${b.fieldKey}\u0000${v.value}`);

    const controller = new AbortController();
    controllerRef.current = controller;
    const timer = setTimeout(() => controller.abort(), AI_TIMEOUT_MS);
    setAiLoading(true);
    void fetchAiSuggestions(endpoint, fresh, controller.signal).then((result) => {
      clearTimeout(timer);
      if (controllerRef.current === controller) setAiLoading(false);
      setSuggestions((prev) => {
        const next = new Map(prev);
        for (const [key, inner] of result) next.set(key, new Map([...(next.get(key) ?? []), ...inner]));
        return next;
      });
    });
  }, [endpoint, buckets]);

  return { suggestions, aiLoading };
}
