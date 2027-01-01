"use client";

import React, { useState } from "react";
import { Button, Divider, Group, Text, Tooltip, UnstyledButton, VisuallyHidden } from "@mantine/core";
import { IconUpload, IconEdit, IconAlertCircle, IconChevronDown } from "@tabler/icons-react";
import { ReviewFilterBar } from "./ReviewFilterBar";
import type { FieldConfig, SheetConfig } from "../types";
import type { UseManualEntryReturn } from "../hooks/useManualEntry";
import { useDynamicRowCount } from "../hooks/useDynamicRowCount";
import { downloadCsv, fileColumns } from "../utils/csvFile";
import { LAYOUT, Z_INDEX } from "../constants";
import { useLanguage } from "../provider/LanguageContext";
import type { Language } from "../texts";

export interface ImportStepProps {
  sheetConfig: SheetConfig;
  isManualEntryMode: boolean;
  onStartManualEntry: () => void;
  onBack: () => void;
  onSubmit: () => void;
  isUploading: boolean;
  isSubmitting: boolean;
  allowInvalidRows: boolean;
  triggerFilePicker: () => void;
  handleFile: (file: File) => Promise<void>;
  offersTemplate: boolean;
  manualEntry: UseManualEntryReturn;
}

const COL_MIN_WIDTH = 150;
const ROW_HEIGHT = LAYOUT.MANUAL_ROW_HEIGHT;
const LINE = "1px solid var(--ff-border)";

export function ImportStep(props: ImportStepProps) {
  const { sheetConfig, isManualEntryMode } = props;
  const { fields } = sheetConfig;
  const required = fields.filter((f) => f.required).length;
  const { say } = useLanguage();
  return (
    <>
      <Group justify="space-between" align="center" mb="sm" gap="sm" data-ff-part="sheet-header">
        <Text size="sm" fw={600}>
          {sheetConfig.name || say("importNoName")}
          <Text span size="xs" c="var(--ff-text-muted)" fw={400} ml={8}>
            {say("importFields", { count: fields.length, required })}
          </Text>
        </Text>
        {isManualEntryMode ? (
          <ManualActions {...props} />
        ) : (
          <Text size="xs" c="var(--ff-text-muted)">{say("importStep")}</Text>
        )}
      </Group>
      <Divider mb="sm" color="var(--ff-border)" data-ff-part="sheet-header-divider" />
      {isManualEntryMode ? <ManualGrid fields={fields} manualEntry={props.manualEntry} /> : <DropZone {...props} />}
    </>
  );
}

// ── File drop ────────────────────────────────────────────────────────

function DropZone({
  sheetConfig, isUploading, triggerFilePicker, handleFile, onStartManualEntry, offersTemplate,
}: ImportStepProps) {
  const [isDragging, setIsDragging] = useState(false);
  const { say } = useLanguage();
  const { fields } = sheetConfig;
  const over = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  };

  return (
    <div
      role="region"
      aria-label={say("dropLabel")}
      onDragEnter={over}
      onDragOver={over}
      onDragLeave={(e) => {
        // Moving onto a child also fires dragleave; only react to leaving the zone.
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        setIsDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setIsDragging(false);
        const file = e.dataTransfer?.files?.[0];
        if (file && !isUploading) void handleFile(file);
      }}
      style={{
        position: "relative",
        minHeight: 460,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
        overflow: "hidden",
        borderRadius: 8,
        border: LINE,
        backgroundColor: "var(--ff-bg)",
      }}
    >
      {/* Empty grid behind the card, showing the columns that are expected */}
      <div aria-hidden="true" style={{ position: "absolute", inset: 0, opacity: 0.55 }}>
        <div style={{ display: "flex", backgroundColor: "var(--ff-bg-subtle)", borderBottom: LINE }}>
          {fields.map((f) => (
            <div
              key={f.key}
              style={{
                flex: `1 0 ${COL_MIN_WIDTH}px`,
                padding: "10px 12px",
                fontSize: 12,
                fontWeight: 600,
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
                borderRight: LINE,
              }}
            >
              {f.label}
              {f.required ? " *" : ""}
            </div>
          ))}
        </div>
        {Array.from({ length: 13 }, (_, i) => (
          <div key={i} style={{ display: "flex", borderBottom: LINE }}>
            {fields.map((f) => (
              <div key={f.key} style={{ flex: `1 0 ${COL_MIN_WIDTH}px`, height: ROW_HEIGHT, borderRight: LINE }} />
            ))}
          </div>
        ))}
      </div>

      <div
        style={{
          position: "relative",
          width: "100%",
          maxWidth: 400,
          padding: "28px 24px",
          textAlign: "center",
          borderRadius: 12,
          backgroundColor: "var(--ff-bg)",
          border: isDragging ? "1.5px dashed var(--ff-text)" : LINE,
          boxShadow: "0 8px 28px -14px rgba(0,0,0,0.25)",
        }}
      >
        <Text size="md" fw={600} mb={4}>
          {say("dropTitle")}
        </Text>
        <Text size="xs" c="var(--ff-text-muted)" mb="md">
          {say("dropFormats")}
        </Text>
        <Group gap="xs" justify="center">
          <Button
            size="sm"
            className="ff-btn-primary"
            leftSection={<IconUpload size={14} />}
            loading={isUploading}
            onClick={triggerFilePicker}
          >
            {say("dropChoose")}
          </Button>
          <Button
            size="sm"
            className="ff-btn-secondary"
            leftSection={<IconEdit size={14} />}
            disabled={isUploading}
            onClick={onStartManualEntry}
          >
            {say("dropManual")}
          </Button>
        </Group>
        {offersTemplate ? (
          <UnstyledButton
            className="ff-link"
            fz="sm"
            mt="md"
            onClick={() =>
              downloadCsv(
                [fileColumns(sheetConfig).map((c) => c.header)],
                say("templateFileName", { slug: sheetConfig.slug })
              )
            }
          >
            {say("dropTemplate")}
          </UnstyledButton>
        ) : null}
      </div>
    </div>
  );
}

// ── Manual entry ─────────────────────────────────────────────────────

function ManualActions({ manualEntry, onBack, onSubmit, isSubmitting, allowInvalidRows }: ImportStepProps) {
  const { counts, filter, setFilter } = manualEntry;
  const blocked = counts.invalid > 0 && !allowInvalidRows;
  const { say } = useLanguage();
  return (
    <Group gap="xs">
      <ReviewFilterBar counts={counts} selected={filter} onSelect={setFilter} />
      <Button size="xs" className="ff-btn-secondary" onClick={onBack} disabled={isSubmitting}>
        {say("manualBack")}
      </Button>
      <Button
        size="xs"
        className="ff-btn-primary"
        onClick={onSubmit}
        loading={isSubmitting}
        disabled={counts.all === 0 || blocked}
        title={blocked ? say("manualBlocked") : undefined}
      >
        {counts.all === 0 ? say("manualSubmit") : say("manualSubmitRows", { count: counts.all })}
      </Button>
    </Group>
  );
}

function ManualGrid({ fields, manualEntry }: { fields: FieldConfig[]; manualEntry: UseManualEntryReturn }) {
  const { setContainerRef, maxRows } = useDynamicRowCount();
  const { say } = useLanguage();
  const rows = manualEntry.visibleRows(maxRows);
  const template = `48px repeat(${fields.length}, minmax(${COL_MIN_WIDTH}px, 1fr))`;
  const headCell: React.CSSProperties = {
    padding: "10px 12px",
    fontSize: 12,
    fontWeight: 600,
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
    borderRight: LINE,
  };

  return (
    <div
      ref={setContainerRef}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) manualEntry.setActiveRow(null);
      }}
      style={{ height: 460, overflow: "auto", border: LINE, borderRadius: 8, backgroundColor: "var(--ff-bg)" }}
    >
      <div role="table" aria-label={say("manualLabel")} style={{ minWidth: 48 + fields.length * COL_MIN_WIDTH }}>
        <div
          role="row"
          style={{
            display: "grid",
            gridTemplateColumns: template,
            position: "sticky",
            top: 0,
            zIndex: 2,
            backgroundColor: "var(--ff-bg-subtle)",
            borderBottom: LINE,
          }}
        >
          <div role="columnheader" style={headCell}>
            <VisuallyHidden>{say("manualRow")}</VisuallyHidden>
          </div>
          {fields.map((f) => (
            <div role="columnheader" key={f.key} title={f.description ?? f.label} style={headCell}>
              {f.label}
              {f.required ? <span style={{ color: "var(--ff-error)" }}> *</span> : null}
            </div>
          ))}
        </div>
        {rows.map((rowIndex) => (
          <div
            role="row"
            key={rowIndex}
            style={{ display: "grid", gridTemplateColumns: template, borderBottom: LINE, height: ROW_HEIGHT }}
          >
            <div
              role="rowheader"
              style={{ borderRight: LINE, fontSize: 11.5, lineHeight: `${ROW_HEIGHT}px`, textAlign: "center", color: "var(--ff-text-muted)" }}
            >
              {rowIndex + 1}
            </div>
            {fields.map((field) => (
              <ManualCell
                key={field.key}
                field={field}
                rowIndex={rowIndex}
                value={manualEntry.data[rowIndex]?.[field.key] ?? ""}
                error={manualEntry.errorFor(rowIndex, field.key)}
                onChange={manualEntry.change}
                onPaste={manualEntry.paste}
                onFocusRow={manualEntry.setActiveRow}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

interface ManualCellProps {
  field: FieldConfig;
  rowIndex: number;
  value: string;
  error?: string;
  onChange: UseManualEntryReturn["change"];
  onPaste: UseManualEntryReturn["paste"];
  onFocusRow: (rowIndex: number) => void;
}

const ManualCell = React.memo(function ManualCell({
  field, rowIndex, value, error, onChange, onPaste, onFocusRow,
}: ManualCellProps) {
  const { say } = useLanguage();
  const common = {
    className: "ff-cell",
    "aria-label": say("manualCell", { label: field.label, row: String(rowIndex + 1) }),
    "aria-invalid": error ? true : undefined,
    value,
    onFocus: () => onFocusRow(rowIndex),
    onPaste: (e: React.ClipboardEvent) => {
      const text = e.clipboardData.getData("text/plain");
      if (!/[\t\n]/.test(text.replace(/\r?\n$/, ""))) return;
      e.preventDefault();
      onPaste(rowIndex, field.key, text);
    },
  };
  const options = optionsFor(field, say);
  // A pasted value a date picker cannot show stays visible as text.
  const useDatePicker = field.type === "date" && (value === "" || /^\d{4}-\d{2}-\d{2}$/.test(value));

  return (
    <div
      role="cell"
      style={{
        position: "relative",
        minWidth: 0,
        borderRight: LINE,
        backgroundColor: error ? "var(--ff-error-bg)" : undefined,
      }}
    >
      {options ? (
        <select {...common} onChange={(e) => onChange(rowIndex, field.key, e.target.value)}>
          <option value=""></option>
          {value && !options.some((o) => o.value === value) ? <option value={value}>{value}</option> : null}
          {options.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
      ) : (
        <input
          {...common}
          type={useDatePicker ? "date" : "text"}
          inputMode={inputModeFor(field)}
          onChange={(e) => onChange(rowIndex, field.key, e.target.value)}
        />
      )}
      {options ? <SelectArrow /> : null}
      {error ? <CellError message={error} right={options || useDatePicker ? 24 : 6} /> : null}
    </div>
  );
});

// ── Shared with the review grid ──────────────────────────────────────

export function optionsFor(field: FieldConfig, say: Language["say"]): { value: string; label: string }[] | null {
  if (field.type === "enum" && field.enum?.length) return field.enum.map((e) => ({ value: e, label: e }));
  if (field.type === "boolean") {
    return [
      { value: "true", label: say("booleanTrue") },
      { value: "false", label: say("booleanFalse") },
    ];
  }
  return null;
}

export function inputModeFor(field?: FieldConfig): React.HTMLAttributes<HTMLElement>["inputMode"] {
  if (field?.type === "number") return "decimal";
  if (field?.type === "phone") return "tel";
  if (field?.type === "email") return "email";
  return undefined;
}

export function SelectArrow() {
  return (
    <IconChevronDown
      size={12}
      aria-hidden="true"
      style={{
        position: "absolute", right: 8, top: "50%", transform: "translateY(-50%)",
        pointerEvents: "none", color: "var(--ff-text-muted)",
      }}
    />
  );
}

export function CellError({ message, right = 6 }: { message: string; right?: number }) {
  return (
    <Tooltip
      label={message}
      multiline
      maw={280}
      zIndex={Z_INDEX.SELECT_COMBOBOX}
      events={{ hover: true, focus: true, touch: true }}
    >
      <span
        role="img"
        aria-label={message}
        style={{
          position: "absolute", right, top: "50%", transform: "translateY(-50%)",
          display: "inline-flex", color: "var(--ff-error)", cursor: "help",
        }}
      >
        <IconAlertCircle size={14} aria-hidden="true" />
      </span>
    </Tooltip>
  );
}
