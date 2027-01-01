"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useFilefeed } from "../hooks/useFilefeed";
import type { Filefeed } from "../types/filefeedTypes";
import { Button, CloseButton, FocusTrap, Group, Modal, Text } from "@mantine/core";
import { useFocusReturn } from "@mantine/hooks";
import { Providers } from "../provider/Providers";
import { useLanguageOf } from "../provider/LanguageContext";
import type { LanguageProps } from "../provider/LanguageContext";
import { Z_INDEX, LAYOUT } from "../constants";

import FilefeedWorkbook from "./FilefeedWorkbook";
import type {
  CreateWorkbookConfig,
  DataRow,
  FieldConfig,
  FilefeedEvents,
  FilefeedWorkbookRef,
  ProcessingOptions,
  TransformRegistry,
  ValidationRegistry,
} from "../types";

export type FilefeedSheetProps<S extends Filefeed.SheetConfig> = LanguageProps & {
  config: S;
  /**
   * Receives the finished rows, all in one call unless `processing.chunkSize`
   * is set. Return a promise to keep the importer open until it settles; if it
   * rejects, the user sees the message and keeps their data.
   */
  onSubmit?: Filefeed.SubmitHandler<S>;
  /** Runs on every row before `onSubmit`. Change the record, or return another one. */
  onRecordHook?: (record: Filefeed.TypedRecordAPI<S>) => Filefeed.TypedRecordAPI<S> | void;
  autoCloseOnComplete?: boolean;
  processing?: ProcessingOptions;
  transformRegistry?: TransformRegistry;
  validationRegistry?: ValidationRegistry;
  /** Everything except submission, which goes through `onSubmit`. */
  events?: Omit<FilefeedEvents, "onWorkbookComplete" | "onSubmitChunk">;
  theme?: "light" | "dark";
  /** Optional URL the SDK can POST to for AI-powered value mapping suggestions. */
  aiSuggestEndpoint?: string;
  /** Optional URL the SDK can POST to for AI-powered column mapping. */
  aiColumnSuggestEndpoint?: string;
  /** @deprecated Use `processing` instead */
  importOptions?: ProcessingOptions;
};

function makeRecordAPI<S extends Filefeed.SheetConfig>(row: Record<string, unknown>): Filefeed.TypedRecordAPI<S> {
  const data: Record<string, unknown> = { ...row };
  return {
    get: (k) => data[k as string],
    set: (k, v) => {
      data[k as string] = v;
    },
    toObject: () => ({ ...data }),
  } as Filefeed.TypedRecordAPI<S>;
}

function applyRecordHook<S extends Filefeed.SheetConfig>(
  rows: Record<string, unknown>[],
  hook?: (r: Filefeed.TypedRecordAPI<S>) => Filefeed.TypedRecordAPI<S> | void
): Record<string, unknown>[] {
  if (!hook) return rows;
  return rows.map((row) => {
    const rec = makeRecordAPI<S>(row);
    const out = hook(rec);
    return (out ?? rec).toObject() as Record<string, unknown>;
  });
}

export function FilefeedSheet<const S extends Filefeed.SheetConfig>({
  config,
  onSubmit,
  onRecordHook,
  autoCloseOnComplete = true,
  processing,
  transformRegistry,
  validationRegistry,
  events,
  theme,
  texts,
  locale,
  aiSuggestEndpoint,
  aiColumnSuggestEndpoint,
  importOptions,
}: FilefeedSheetProps<S>) {
  const { say } = useLanguageOf({ texts, locale });
  const { open, portalContainer, closePortal } = useFilefeed();
  const wbRef = useRef<FilefeedWorkbookRef | null>(null);

  const effectiveProcessing = processing ?? importOptions;
  const wbConfig = useMemo<CreateWorkbookConfig>(() => ({
    name: config.name,
    sheets: [
      {
        name: config.name,
        slug: config.slug,
        fields: config.fields.map((f) => ({ ...f, label: f.label || f.key })) as FieldConfig[],
        ...(config.pipelineMappings ? { pipelineMappings: config.pipelineMappings } : {}),
        ...(config.mappingConfidenceThreshold != null
          ? { mappingConfidenceThreshold: config.mappingConfidenceThreshold }
          : {}),
      },
    ],
    processing: effectiveProcessing,
    transformRegistry,
    validationRegistry,
    aiSuggestEndpoint,
    aiColumnSuggestEndpoint,
  }), [config, effectiveProcessing, transformRegistry, validationRegistry, aiSuggestEndpoint, aiColumnSuggestEndpoint]);

  const [confirmOpen, setConfirmOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const isChunked = Boolean(effectiveProcessing?.chunkSize && effectiveProcessing.chunkSize > 0);
  useFocusReturn({ opened: open });

  const close = useCallback(() => {
    setConfirmOpen(false);
    wbRef.current?.cancelProcessing();
    closePortal();
  }, [closePortal]);

  /** Only asks when there is something to lose. */
  const requestClose = useCallback(() => {
    if (wbRef.current?.hasData()) setConfirmOpen(true);
    else close();
  }, [close]);

  useEffect(() => {
    if (!open || confirmOpen) return;
    // Capture phase, so an open dropdown is still there to be noticed.
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const root = rootRef.current;
      const target = e.target as HTMLElement | null;
      if (target !== document.body && !root?.contains(target)) return;
      if (target?.classList.contains("ff-cell")) return;
      if (root?.closest(".filefeed-root")?.querySelector('[data-filefeed-popups] :is([role="listbox"], [role="dialog"])')) return;
      // With the picker of the sheet and header row open, or the panel of find
      // and replace, Escape closes only that.
      const closePanel = root?.querySelector<HTMLElement>(
        '[data-ff-part="source-cancel"], [data-ff-part="find-replace-close"]'
      );
      if (closePanel) {
        e.preventDefault();
        closePanel.click();
        return;
      }
      requestClose();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, confirmOpen, requestClose]);

  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  const wbEvents = useMemo<FilefeedEvents>(() => {
    const deliver = (rows: DataRow[], chunkIndex: number, totalChunks: number) =>
      onSubmit?.({
        rows: applyRecordHook<S>(rows.map((r) => r.data), onRecordHook) as Filefeed.RecordFor<S>[],
        slug: config.slug,
        chunkIndex,
        totalChunks,
      });
    return {
      ...events,
      ...(isChunked
        ? { onSubmitChunk: ({ rows, chunkIndex, totalChunks }) => deliver(rows, chunkIndex, totalChunks) }
        : { onWorkbookComplete: (rows) => deliver(rows, 0, 1) }),
      onSubmitComplete: () => {
        events?.onSubmitComplete?.();
        if (autoCloseOnComplete) closePortal();
      },
    };
  }, [events, onSubmit, onRecordHook, config.slug, isChunked, autoCloseOnComplete, closePortal]);

  if (!open || !portalContainer) return null;

  return createPortal(
    <Providers colorScheme={theme} popups="inside">
      <FocusTrap active={!confirmOpen} innerRef={rootRef}>
        <div
          role="dialog"
          aria-label={config.name}
          tabIndex={-1}
          data-autofocus
          onClick={(e) => e.stopPropagation()}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: Z_INDEX.SHEET_OVERLAY,
            overflowY: "auto",
            padding: "clamp(8px, 3vw, 32px)",
            outline: "none",
            background: "var(--ff-overlay)",
          }}
        >
          <div
            style={{
              maxWidth: LAYOUT.SHEET_MODAL_MAX_WIDTH,
              margin: "0 auto",
              padding: 12,
              borderRadius: 12,
              backgroundColor: "var(--ff-bg-subtle)",
              boxShadow: "0 10px 30px rgba(0,0,0,0.25)",
            }}
          >
            <Group justify="space-between" wrap="nowrap" pl={4} pb={10}>
              <Text fw={600} size="md" truncate>{config.name}</Text>
              <CloseButton aria-label={say("importerClose")} onClick={requestClose} style={{ color: "var(--ff-text)" }} />
            </Group>
            <FilefeedWorkbook ref={wbRef} config={wbConfig} events={wbEvents} theme={theme} texts={texts} locale={locale} />
          </div>
          <Modal
            opened={confirmOpen}
            onClose={() => setConfirmOpen(false)}
            title={say("closeTitle")}
            centered
            withinPortal={false}
            zIndex={Z_INDEX.SHEET_CONFIRM_MODAL}
            classNames={{ content: "ff-card", header: "ff-card" }}
          >
            <Text size="sm" mb="md">{say("closeMessage")}</Text>
            <Group justify="flex-end" gap="sm">
              <Button className="ff-btn-secondary" onClick={() => setConfirmOpen(false)}>{say("closeCancel")}</Button>
              <Button className="ff-btn-danger" onClick={close}>{say("closeConfirm")}</Button>
            </Group>
          </Modal>
        </div>
      </FocusTrap>
    </Providers>,
    portalContainer
  );
}
