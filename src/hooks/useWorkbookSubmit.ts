import { useCallback, useEffect, useRef, useState } from "react";
import type { DataRow, FilefeedEvents } from "../types";
import { PROCESSING } from "../constants";
import type { Language } from "../texts";

interface UseWorkbookSubmitArgs {
  chunkSize: number | undefined;
  eventsRef: { readonly current: FilefeedEvents | undefined };
  onComplete: (rowCount: number) => void;
  onError: (message: string, originalError: unknown) => void;
  language: Language;
}

const reasonOf = (err: unknown, { say }: Language): string =>
  err instanceof Error && err.message ? err.message : say("submitFailed");

export function useWorkbookSubmit({ chunkSize, eventsRef, onComplete, onError, language }: UseWorkbookSubmitArgs) {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  /** Where to continue after a failed batch, as long as the rows did not change. */
  const resumeRef = useRef<{ rows: DataRow[]; index: number } | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const submitRows = useCallback(
    async (rows: DataRow[]) => {
      if (busyRef.current || rows.length === 0) return;
      busyRef.current = true;
      setIsSubmitting(true);
      try {
        const events = eventsRef.current;
        events?.onSubmitStart?.();

        if (events?.onSubmitChunk) {
          const size = chunkSize && chunkSize > 0 ? chunkSize : PROCESSING.DEFAULT_CHUNK_SIZE;
          const totalChunks = Math.ceil(rows.length / size);
          const resume = resumeRef.current;
          for (let i = resume?.rows === rows ? resume.index : 0; i < totalChunks; i++) {
            if (!mountedRef.current) return;
            const args = { rows: rows.slice(i * size, (i + 1) * size), chunkIndex: i, totalChunks };
            try {
              await events.onSubmitChunk(args);
            } catch {
              // One retry covers short network failures.
              try {
                await events.onSubmitChunk(args);
              } catch (err) {
                resumeRef.current = { rows, index: i };
                const reason = reasonOf(err, language);
                onError(language.say("submitStopped", { reason, sent: i, count: totalChunks }), err);
                return;
              }
            }
            await new Promise<void>((r) => setTimeout(r, 0));
          }
          resumeRef.current = null;
        } else {
          await events?.onWorkbookComplete?.(rows);
        }

        eventsRef.current?.onSubmitComplete?.();
        if (mountedRef.current) onComplete(rows.length);
      } catch (err) {
        onError(reasonOf(err, language), err);
      } finally {
        busyRef.current = false;
        if (mountedRef.current) setIsSubmitting(false);
      }
    },
    [chunkSize, eventsRef, onComplete, onError, language]
  );

  return { submitRows, isSubmitting } as const;
}
