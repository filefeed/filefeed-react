"use client";

import React, {
  useState,
  useMemo,
  useCallback,
  useEffect,
  useRef,
} from "react";
import {
  Group,
  Text,
  Select,
  Stack,
  Button,
  Box,
  Loader,
  Popover,
  UnstyledButton,
  Tooltip,
  VisuallyHidden,
} from "@mantine/core";
import { IconWand, IconCheck } from "@tabler/icons-react";
import { MappingInterfaceProps, FieldMapping, FieldConfig } from "../types";
import { Z_INDEX } from "../constants";
import {
  fieldMappingsToMappingState,
  mappingStateToFieldMappings,
  collectHeaderSamples,
  getUnmappedRequiredFields,
} from "../utils/dataProcessing";
import { headerLooksLikeCode, isExactHeaderMatch } from "../utils/mappingDisplay";
import { useLanguage } from "../provider/LanguageContext";

const C = {
  ink: "var(--ff-text)",
  slate: "var(--ff-text-secondary)",
  muted: "var(--ff-text-muted)",
  blue: "var(--ff-accent)",
  bg: "var(--ff-bg-hover)",
  border: "var(--ff-border)",
} as const;

const ROW_HEIGHT = 44;
const TABLE_MAX_HEIGHT = 520;
const MOBILE_BREAKPOINT = 639;
const SAMPLE_COUNT = 3;
const SAMPLE_MAX_LEN = 40;
const TRANSFORM_COL_ICON = 48;
const TRANSFORM_COL_LABEL = 176;

const selectComboboxProps = {
  withinPortal: true,
  zIndex: Z_INDEX.SELECT_COMBOBOX,
} as const;

type Origin = "ai" | "exact" | "fuzzy" | null;
type TargetOption = { value: string; label: string };

// ─────────────────────────────────────────────────────────────────────
// Small helpers
// ─────────────────────────────────────────────────────────────────────

/** True below 640px. SSR-safe: starts as desktop, corrects after mount. */
function useIsNarrow(maxWidth: number = MOBILE_BREAKPOINT): boolean {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(`(max-width: ${maxWidth}px)`);
    const update = () => setNarrow(mq.matches);
    update();
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", update);
      return () => mq.removeEventListener("change", update);
    }
    mq.addListener(update);
    return () => mq.removeListener(update);
  }, [maxWidth]);
  return narrow;
}

const joinLabels = (fields: FieldConfig[], separator: string): string =>
  fields.map((f) => f.label || f.key).join(separator);

// ─────────────────────────────────────────────────────────────────────
// Presentational bits
// ─────────────────────────────────────────────────────────────────────

const ORIGIN_HINT = {
  ai: "mappingByAi",
  exact: "mappingByName",
  fuzzy: "mappingBySimilarName",
} as const;

function OriginDot({ origin }: { origin: Origin }) {
  const { say } = useLanguage();
  if (!origin) return <span aria-hidden="true" style={{ display: "inline-block", width: 4, height: 4 }} />;
  const solid = origin === "ai" || origin === "exact";
  const hint = say(ORIGIN_HINT[origin]);
  return (
    <Tooltip label={hint} withinPortal zIndex={Z_INDEX.SELECT_COMBOBOX} openDelay={300}>
      <span
        role="img"
        aria-label={hint}
        style={{
          display: "inline-block",
          width: 4,
          height: 4,
          borderRadius: "50%",
          boxSizing: "border-box",
          backgroundColor: solid ? C.blue : "transparent",
          border: `1px solid ${C.blue}`,
        }}
      />
    </Tooltip>
  );
}

function RequiredTag({ style }: { style?: React.CSSProperties }) {
  const { say } = useLanguage();
  return (
    <span
      style={{
        display: "inline-block",
        fontSize: 10.5,
        lineHeight: "16px",
        fontWeight: 500,
        letterSpacing: "0.02em",
        color: C.muted,
        border: `1px solid ${C.border}`,
        borderRadius: 4,
        padding: "0 6px",
        backgroundColor: "var(--ff-bg)",
        whiteSpace: "nowrap",
        ...style,
      }}
    >
      {say("mappingRequired")}
    </span>
  );
}

interface TargetSelectProps {
  header: string;
  value: string | null;
  options: TargetOption[];
  fieldByKey: Map<string, FieldConfig>;
  usedBy: Map<string, string>;
  origin: Origin;
  onChange: (value: string | null) => void;
}

function TargetSelect({ header, value, options, fieldByKey, usedBy, origin, onChange }: TargetSelectProps) {
  const isMapped = !!value;
  const selectedRequired = isMapped && !!fieldByKey.get(value)?.required;
  const { say } = useLanguage();

  const renderOption = useCallback(
    ({ option, checked }: { option: TargetOption; checked?: boolean }) => {
      const field = fieldByKey.get(option.value);
      const owner = usedBy.get(option.value);
      const elsewhere = owner && owner !== header ? owner : null;
      return (
        <Group gap={8} wrap="nowrap" justify="space-between" style={{ width: "100%", minWidth: 0 }}>
          <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
            {checked ? (
              <IconCheck size={14} style={{ color: C.ink, flex: "0 0 auto" }} aria-hidden="true" />
            ) : null}
            <Box style={{ minWidth: 0 }}>
              <Text size="sm" c={C.ink} truncate>
                {option.label}
              </Text>
              {field?.description ? (
                <Text size="xs" c={C.muted} lineClamp={2}>
                  {field.description}
                </Text>
              ) : null}
            </Box>
            {elsewhere ? (
              <Text size="xs" c={C.muted} truncate style={{ minWidth: 0 }}>
                {say("mappingFieldTaken", { column: elsewhere })}
              </Text>
            ) : null}
          </Group>
          {field?.required ? <RequiredTag /> : null}
        </Group>
      );
    },
    [fieldByKey, usedBy, header, say]
  );

  return (
    <Box style={{ position: "relative", width: "100%", minWidth: 0 }}>
      <Select
        aria-label={say("mappingField", { column: header })}
        placeholder={say("mappingFieldEmpty")}
        value={value}
        onChange={(v) => onChange(v ?? null)}
        data={options}
        searchable
        clearable
        clearButtonProps={{ "aria-label": say("mappingFieldClear", { column: header }) }}
        nothingFoundMessage={say("mappingFieldNotFound")}
        size="sm"
        radius={6}
        comboboxProps={selectComboboxProps}
        leftSection={<OriginDot origin={origin} />}
        leftSectionWidth={18}
        leftSectionPointerEvents={origin ? "auto" : "none"}
        renderOption={renderOption}
        classNames={{ input: "ff-input", dropdown: "ff-dropdown" }}
        styles={{
          input: {
            height: 36,
            minHeight: 36,
            paddingRight: selectedRequired ? 104 : undefined,
          },
          section: { color: C.muted },
        }}
      />
      {selectedRequired ? (
        <RequiredTag
          style={{ position: "absolute", right: 34, top: 10, pointerEvents: "none" }}
        />
      ) : null}
    </Box>
  );
}

interface TransformPickerProps {
  header: string;
  current: string | null | undefined;
  transformKeys: string[];
  variant: "icon" | "link";
  onChange: (transform: string | null) => void;
}

function TransformPicker({ header, current, transformKeys, variant, onChange }: TransformPickerProps) {
  const [opened, setOpened] = useState(false);
  const { say, transformLabel, transformExample } = useLanguage();
  const label = current ? transformLabel(current) : null;

  const pick = (key: string | null) => {
    onChange(key);
    setOpened(false);
  };

  const target =
    variant === "icon" ? (
      <UnstyledButton
        aria-label={
          label
            ? say("transformCurrentLabel", { column: header, transform: label })
            : say("transformAddLabel", { column: header })
        }
        aria-haspopup="listbox"
        aria-expanded={opened}
        title={label ?? say("transformAdd")}
        onClick={() => setOpened((o) => !o)}
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 6,
          height: 28,
          maxWidth: "100%",
          padding: label ? "0 8px 0 6px" : "0 6px",
          borderRadius: 6,
          color: label ? C.ink : C.muted,
          backgroundColor: opened ? C.bg : "transparent",
        }}
      >
        <IconWand size={15} aria-hidden="true" style={{ flex: "0 0 auto" }} />
        {label ? (
          <Text size="xs" c={C.ink} truncate style={{ minWidth: 0 }}>
            {label}
          </Text>
        ) : null}
      </UnstyledButton>
    ) : (
      <UnstyledButton
        aria-haspopup="listbox"
        aria-expanded={opened}
        onClick={() => setOpened((o) => !o)}
        style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
      >
        <IconWand size={14} aria-hidden="true" style={{ color: C.muted }} />
        <Text size="xs" c={label ? C.ink : C.muted} style={{ textDecoration: "underline", textUnderlineOffset: 2 }}>
          {label ? say("transformCurrent", { transform: label }) : say("transformAdd")}
        </Text>
      </UnstyledButton>
    );

  return (
    <Popover
      opened={opened}
      onChange={setOpened}
      position="bottom-end"
      withinPortal
      zIndex={Z_INDEX.SELECT_COMBOBOX}
      shadow="md"
      radius={8}
      width={280}
      trapFocus
      returnFocus
    >
      <Popover.Target>{target}</Popover.Target>
      <Popover.Dropdown p={4} className="ff-dropdown">
        <Box role="listbox" aria-label={say("transformList", { column: header })}>
          <TransformOption
            label={say("transformNone")}
            selected={!current}
            onClick={() => pick(null)}
          />
          {transformKeys.map((key) => (
            <TransformOption
              key={key}
              label={transformLabel(key)}
              example={transformExample(key)}
              selected={current === key}
              onClick={() => pick(key)}
            />
          ))}
        </Box>
      </Popover.Dropdown>
    </Popover>
  );
}

function TransformOption({
  label,
  example,
  selected,
  onClick,
}: {
  label: string;
  example?: string;
  selected: boolean;
  onClick: () => void;
}) {
  const [hover, setHover] = useState(false);
  return (
    <UnstyledButton
      role="option"
      aria-selected={selected}
      onClick={onClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        display: "block",
        width: "100%",
        padding: "7px 10px",
        borderRadius: 6,
        backgroundColor: selected || hover ? C.bg : "transparent",
      }}
    >
      <Group gap={8} wrap="nowrap" justify="space-between">
        <Box style={{ minWidth: 0 }}>
          <Text size="sm" c={C.ink} fw={selected ? 600 : 400}>
            {label}
          </Text>
          {example ? (
            <Text size="xs" c={C.muted} ff="monospace" mt={2} truncate>
              {example}
            </Text>
          ) : null}
        </Box>
        {selected ? <IconCheck size={14} style={{ color: C.ink, flex: "0 0 auto" }} aria-hidden="true" /> : null}
      </Group>
    </UnstyledButton>
  );
}

// ─────────────────────────────────────────────────────────────────────
// Rows
// ─────────────────────────────────────────────────────────────────────

interface RowData {
  header: string;
  target: string | null;
  samples: string;
  origin: Origin;
  transform: string | null | undefined;
  showTransform: boolean;
  options: TargetOption[];
}

interface RowProps {
  row: RowData;
  isLast: boolean;
  fieldByKey: Map<string, FieldConfig>;
  usedBy: Map<string, string>;
  transformKeys: string[];
  onMappingUpdate: (source: string, target: string | null) => void;
  onTransformUpdate: (source: string, transform: string | null) => void;
}

const cellStyle = (isLast: boolean): React.CSSProperties => ({
  height: ROW_HEIGHT,
  padding: "0 12px",
  verticalAlign: "middle",
  borderBottom: isLast ? "none" : `1px solid ${C.border}`,
  boxSizing: "border-box",
});

const TableRow = React.memo(function TableRow({
  row,
  isLast,
  fieldByKey,
  usedBy,
  transformKeys,
  onMappingUpdate,
  onTransformUpdate,
}: RowProps) {
  const textColor = row.target ? C.ink : C.muted;
  const { say } = useLanguage();
  const cs = cellStyle(isLast);
  return (
    <tr data-ff-mapping-row={row.header} data-ff-mapped={row.target ? "true" : "false"}>
      <td style={cs}>
        <Text
          size="sm"
          fw={500}
          c={textColor}
          truncate
          title={row.header}
          ff={headerLooksLikeCode(row.header) ? "monospace" : undefined}
        >
          {row.header}
        </Text>
      </td>
      <td style={cs}>
        <Text size="sm" c={C.muted} truncate title={row.samples || undefined}>
          {row.samples || say("mappingNoSamples")}
        </Text>
      </td>
      <td style={{ ...cs, padding: "0 8px 0 12px" }}>
        <TargetSelect
          header={row.header}
          value={row.target}
          options={row.options}
          fieldByKey={fieldByKey}
          usedBy={usedBy}
          origin={row.origin}
          onChange={(v) => onMappingUpdate(row.header, v)}
        />
      </td>
      <td style={{ ...cs, padding: "0 8px", textAlign: "right" }}>
        {row.showTransform ? (
          <TransformPicker
            header={row.header}
            current={row.transform}
            transformKeys={transformKeys}
            variant="icon"
            onChange={(t) => onTransformUpdate(row.header, t)}
          />
        ) : null}
      </td>
    </tr>
  );
});

const CardRow = React.memo(function CardRow({
  row,
  fieldByKey,
  usedBy,
  transformKeys,
  onMappingUpdate,
  onTransformUpdate,
}: Omit<RowProps, "isLast">) {
  const textColor = row.target ? C.ink : C.muted;
  const { say } = useLanguage();
  return (
    <Box
      data-ff-mapping-row={row.header}
      data-ff-mapped={row.target ? "true" : "false"}
      style={{ border: `1px solid ${C.border}`, borderRadius: 8, padding: 12 }}
    >
      <Text
        size="sm"
        fw={500}
        c={textColor}
        truncate
        title={row.header}
        ff={headerLooksLikeCode(row.header) ? "monospace" : undefined}
      >
        {row.header}
      </Text>
      <Text size="xs" c={C.muted} truncate mt={2} title={row.samples || undefined}>
        {row.samples || say("mappingNoSamples")}
      </Text>
      <Box mt={8}>
        <TargetSelect
          header={row.header}
          value={row.target}
          options={row.options}
          fieldByKey={fieldByKey}
          usedBy={usedBy}
          origin={row.origin}
          onChange={(v) => onMappingUpdate(row.header, v)}
        />
      </Box>
      {row.showTransform ? (
        <Box mt={8}>
          <TransformPicker
            header={row.header}
            current={row.transform}
            transformKeys={transformKeys}
            variant="link"
            onChange={(t) => onTransformUpdate(row.header, t)}
          />
        </Box>
      ) : null}
    </Box>
  );
});

// ─────────────────────────────────────────────────────────────────────
// Mapping step
// ─────────────────────────────────────────────────────────────────────

const MappingInterface: React.FC<MappingInterfaceProps> = ({
  importedHeaders,
  fields,
  mapping,
  onMappingChange,
  importedData,
  onBack,
  onContinue,
  fieldMappings,
  onFieldMappingsChange,
  transformRegistry,
  isProcessing,
  canContinue,
  aiMappingPending = false,
  allowUnmappedRequired = false,
  aiMappedSources,
  sourceSummary,
  onChangeSource,
}) => {
  const isNarrow = useIsNarrow();
  const { say } = useLanguage();
  const [showOptional, setShowOptional] = useState(false);

  // Columns the user changed by hand lose their confidence dot. Reset on a
  // new file (headers change) so the next import starts clean.
  const userEditedRef = useRef<Set<string>>(new Set());
  const headersKey = importedHeaders.join("\u0000");
  useEffect(() => {
    userEditedRef.current = new Set();
  }, [headersKey]);
  const [, bump] = useState(0);

  const effectiveMapping = useMemo(
    () => (fieldMappings ? fieldMappingsToMappingState(fieldMappings) : mapping),
    [fieldMappings, mapping]
  );

  const handleMappingUpdate = useCallback(
    (sourceColumn: string, targetField: string | null) => {
      const defaultTransformOf = (key: string): Pick<FieldMapping, "transform"> => {
        const transform = fields.find((f) => f.key === key)?.defaultTransform;
        return transform ? { transform } : {};
      };
      userEditedRef.current.add(sourceColumn);
      bump((n) => n + 1);

      // One target per column: taking a target from another column frees it.
      const newMapping: Record<string, string | null> = { ...mapping };
      if (targetField) {
        for (const [src, tgt] of Object.entries(newMapping)) {
          if (src !== sourceColumn && tgt === targetField) newMapping[src] = null;
        }
      }
      newMapping[sourceColumn] = targetField;
      onMappingChange(newMapping, sourceColumn);

      if (onFieldMappingsChange) {
        const base: FieldMapping[] = fieldMappings
          ? [...fieldMappings]
          : mappingStateToFieldMappings(newMapping);
        let fm = targetField
          ? base.filter((m) => m.source === sourceColumn || m.target !== targetField)
          : base;
        const idx = fm.findIndex((m) => m.source === sourceColumn);
        if (idx >= 0) {
          // The old transform and value fixes belonged to the old field.
          if (targetField) fm[idx] = { source: sourceColumn, target: targetField, ...defaultTransformOf(targetField) };
          else fm = fm.filter((m) => m.source !== sourceColumn);
        } else if (targetField) {
          fm.push({ source: sourceColumn, target: targetField, ...defaultTransformOf(targetField) });
        }
        onFieldMappingsChange(fm);
      }
    },
    [mapping, onMappingChange, fieldMappings, onFieldMappingsChange, fields]
  );

  const handleTransformUpdate = useCallback(
    (sourceColumn: string, transformName: string | null) => {
      if (!onFieldMappingsChange) return;
      const current = fieldMappings || mappingStateToFieldMappings(mapping);
      const idx = current.findIndex((m) => m.source === sourceColumn);
      if (idx < 0) return;
      const updated = [...current];
      updated[idx] = { ...updated[idx], transform: transformName };
      onFieldMappingsChange(updated);
    },
    [fieldMappings, mapping, onFieldMappingsChange]
  );

  const fieldByKey = useMemo(() => {
    const m = new Map<string, FieldConfig>();
    for (const f of fields) m.set(f.key, f);
    return m;
  }, [fields]);

  // target key -> source column currently feeding it
  const usedBy = useMemo(() => {
    const m = new Map<string, string>();
    for (const [src, tgt] of Object.entries(effectiveMapping)) if (tgt) m.set(tgt, src);
    return m;
  }, [effectiveMapping]);

  const currentFieldMappings = useMemo(
    () => fieldMappings ?? mappingStateToFieldMappings(effectiveMapping),
    [fieldMappings, effectiveMapping]
  );

  const { mappedTargets, missingRequired, unmappedOptional } = useMemo(() => {
    const mappedKeys = new Set(usedBy.keys());
    return {
      mappedTargets: fields.filter((f) => mappedKeys.has(f.key)).length,
      missingRequired: getUnmappedRequiredFields(fields, currentFieldMappings),
      unmappedOptional: fields.filter((f) => !f.required && !mappedKeys.has(f.key)),
    };
  }, [fields, usedBy, currentFieldMappings]);

  const allOptions = useMemo<TargetOption[]>(
    () => fields.map((f) => ({ value: f.key, label: f.label || f.key })),
    [fields]
  );

  const samplesByHeader = useMemo(() => {
    const raw = collectHeaderSamples(importedHeaders, importedData?.rows ?? [], SAMPLE_COUNT, SAMPLE_MAX_LEN);
    const out: Record<string, string> = {};
    for (const h of importedHeaders) out[h] = (raw[h] || []).join("  ·  ");
    return out;
  }, [importedHeaders, importedData?.rows]);

  const transformKeys = useMemo(() => Object.keys(transformRegistry || {}), [transformRegistry]);
  const hasRegistry = transformKeys.length > 0;
  const aiSet = useMemo(() => new Set(aiMappedSources || []), [aiMappedSources]);

  const rows = useMemo<RowData[]>(() => {
    return importedHeaders.map((header) => {
      const target = effectiveMapping[header] || null;
      const fm = currentFieldMappings.find((m) => m.source === header);
      const transform =
        fm?.transform === undefined && target ? fieldByKey.get(target)?.defaultTransform : fm?.transform;
      let origin: Origin = null;
      if (target && !userEditedRef.current.has(header)) {
        const field = fieldByKey.get(target);
        if (aiSet.has(header)) origin = "ai";
        else if (field && isExactHeaderMatch(header, field)) origin = "exact";
        else origin = "fuzzy";
      }
      return {
        header,
        target,
        samples: samplesByHeader[header] || "",
        origin,
        transform,
        showTransform: !!target && (hasRegistry || !!transform),
        options: allOptions,
      };
    });
    // userEditedRef is read here on purpose; `bump` re-renders after edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [importedHeaders, effectiveMapping, currentFieldMappings, fieldByKey, aiSet, samplesByHeader, hasRegistry, allOptions, userEditedRef.current.size]);

  const anyTransformLabel = rows.some((r) => r.showTransform && r.transform);
  const transformColWidth = anyTransformLabel ? TRANSFORM_COL_LABEL : TRANSFORM_COL_ICON;

  const continueAllowed = canContinue !== false;
  const progress = fields.length > 0 ? Math.round((mappedTargets / fields.length) * 100) : 0;

  const optionalToggle =
    unmappedOptional.length > 0 ? (
      <Box>
        <UnstyledButton
          onClick={() => setShowOptional((v) => !v)}
          aria-expanded={showOptional}
          aria-controls="ff-unmapped-optional"
        >
          <Text size="sm" c={C.muted} style={{ textDecoration: "underline", textUnderlineOffset: 2 }}>
            {say(showOptional ? "mappingHideOptional" : "mappingShowOptional", { count: unmappedOptional.length })}
          </Text>
        </UnstyledButton>
        {showOptional ? (
          <Text id="ff-unmapped-optional" size="sm" c={C.muted} mt={4}>
            {say("mappingOptionalFields", { fields: joinLabels(unmappedOptional, say("separator")) })}
          </Text>
        ) : null}
      </Box>
    ) : null;

  return (
    <Box data-ff-part="mapping-step">
      {/* Top bar */}
      <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
        <Box style={{ minWidth: 180 }}>
          <Text size="sm" c={C.slate} data-ff-part="mapping-progress" aria-live="polite">
            {say("mappingProgress", { mapped: mappedTargets, count: fields.length })}
          </Text>
          <Box
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={fields.length}
            aria-valuenow={mappedTargets}
            aria-label={say("mappingProgressLabel")}
            style={{ marginTop: 6, height: 2, borderRadius: 1, backgroundColor: C.border, overflow: "hidden" }}
          >
            <Box style={{ width: `${progress}%`, height: "100%", backgroundColor: C.ink, transition: "width 0.2s ease" }} />
          </Box>
        </Box>

        <Group gap="xs">
          <Button size="xs" radius={6} onClick={onBack} className="ff-btn-secondary">
            {say("mappingBack")}
          </Button>
          {isProcessing ? (
            <Group gap={6}>
              <Loader size="xs" color="gray" />
              <Text size="xs" c={C.muted}>{say("mappingProcessing")}</Text>
            </Group>
          ) : null}
          <Button
            size="xs"
            radius={6}
            disabled={isProcessing || aiMappingPending || !continueAllowed}
            data-ff-ai-pending={aiMappingPending || undefined}
            onClick={() => {
              if (continueAllowed) onContinue?.();
            }}
            className="ff-btn-primary"
          >
            {say(aiMappingPending ? "mappingMatching" : "mappingContinue")}
          </Button>
        </Group>
      </Group>

      {/* Required fields the file does not have */}
      {missingRequired.length > 0 ? (
        <Box
          role="status"
          data-ff-part="missing-required"
          mt={12}
          style={{ backgroundColor: C.bg, borderRadius: 8, padding: "10px 12px" }}
        >
          <Text size="sm" c={C.ink}>
            <span style={{ fontWeight: 600 }}>{say("mappingMissing")}</span>{" "}
            {say("mappingMissingFields", { fields: joinLabels(missingRequired, say("separator")) })}
          </Text>
          <Text size="sm" c={C.slate} mt={2}>
            {say(allowUnmappedRequired ? "mappingMissingAllowed" : "mappingMissingBlocked")}
          </Text>
          {optionalToggle ? <Box mt={6}>{optionalToggle}</Box> : null}
        </Box>
      ) : optionalToggle ? (
        <Box mt={12}>{optionalToggle}</Box>
      ) : null}

      {sourceSummary ? (
        <Group gap={8} mt={12} data-ff-part="source">
          <Text size="sm" c={C.slate} style={{ minWidth: 0, overflowWrap: "anywhere" }}>{sourceSummary}</Text>
          {onChangeSource ? (
            <UnstyledButton
              className="ff-link"
              fz="sm"
              aria-label={say(importedData?.sheetName === undefined ? "sourceChangeRow" : "sourceChangeSheet")}
              data-ff-part="source-change"
              // Not `disabled`: the focus comes back here while the new columns are still being matched.
              aria-disabled={isProcessing || undefined}
              onClick={() => {
                if (!isProcessing) onChangeSource();
              }}
            >
              {say("sourceChange")}
            </UnstyledButton>
          ) : null}
        </Group>
      ) : null}

      {/* Mapping table (desktop) or stacked cards (mobile) */}
      {isNarrow ? (
        <Stack gap={8} mt={12} data-ff-part="mapping-cards">
          {rows.map((row) => (
            <CardRow
              key={row.header}
              row={row}
              fieldByKey={fieldByKey}
              usedBy={usedBy}
              transformKeys={transformKeys}
              onMappingUpdate={handleMappingUpdate}
              onTransformUpdate={handleTransformUpdate}
            />
          ))}
        </Stack>
      ) : (
        <Box
          mt={12}
          data-ff-part="mapping-table"
          style={{ border: `1px solid ${C.border}`, borderRadius: 8, overflow: "hidden", backgroundColor: "var(--ff-bg)" }}
        >
          <Box style={{ maxHeight: TABLE_MAX_HEIGHT, overflow: "auto" }}>
            <table
              aria-label={say("mappingTable")}
              style={{ width: "100%", minWidth: 720, borderCollapse: "separate", borderSpacing: 0, tableLayout: "fixed" }}
            >
              <colgroup>
                <col style={{ width: "24%" }} />
                <col style={{ width: "32%" }} />
                <col />
                <col style={{ width: transformColWidth }} />
              </colgroup>
              <thead>
                <tr>
                  {(["mappingColumnHead", "mappingSamplesHead", "mappingFieldHead", "mappingTransformHead"] as const).map((text) => (
                    <th
                      key={text}
                      scope="col"
                      style={{
                        position: "sticky",
                        top: 0,
                        zIndex: 2,
                        height: 40,
                        padding: "0 12px",
                        textAlign: "left",
                        backgroundColor: "var(--ff-bg)",
                        borderBottom: `1px solid ${C.border}`,
                        boxSizing: "border-box",
                      }}
                    >
                      <Text size="xs" fw={500} c={C.muted}>
                        {text === "mappingTransformHead" ? <VisuallyHidden>{say(text)}</VisuallyHidden> : say(text)}
                      </Text>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, i) => (
                  <TableRow
                    key={row.header}
                    row={row}
                    isLast={i === rows.length - 1}
                    fieldByKey={fieldByKey}
                    usedBy={usedBy}
                    transformKeys={transformKeys}
                    onMappingUpdate={handleMappingUpdate}
                    onTransformUpdate={handleTransformUpdate}
                  />
                ))}
              </tbody>
            </table>
          </Box>
        </Box>
      )}
    </Box>
  );
};

export default MappingInterface;
