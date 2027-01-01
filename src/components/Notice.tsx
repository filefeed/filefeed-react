import React from "react";
import { CloseButton } from "@mantine/core";
import { useLanguage } from "../provider/LanguageContext";

export interface NoticeState {
  kind: "error" | "success";
  message: string;
}

export function Notice({ notice, onClose }: { notice: NoticeState; onClose?: () => void }) {
  const { kind, message } = notice;
  const { say } = useLanguage();
  return (
    <div
      role={kind === "error" ? "alert" : "status"}
      data-ff-part={`notice-${kind}`}
      style={{
        display: "flex",
        alignItems: "flex-start",
        justifyContent: "space-between",
        gap: 12,
        marginBottom: 12,
        padding: "10px 12px",
        borderRadius: 8,
        fontSize: 13.5,
        color: `var(--ff-${kind})`,
        backgroundColor: `var(--ff-${kind}-bg)`,
        border: `1px solid var(--ff-${kind}-border)`,
      }}
    >
      <span style={{ overflowWrap: "anywhere" }}>{message}</span>
      {onClose ? (
        <CloseButton size="sm" aria-label={say("noticeDismiss")} onClick={onClose} style={{ color: "inherit", flex: "0 0 auto" }} />
      ) : null}
    </div>
  );
}
