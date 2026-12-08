"use client";

import { useCallback } from "react";
import { toast } from "sonner";
import { apiDownload } from "@/lib/api";
import { useTranslations } from "@/lib/i18n";
import type { MessageDetail } from "@/types/message";

/** The path of a message's RFC 822 source (`GET /api/messages/{folder}/{uid}/raw`). */
export function rawMessagePath(message: Pick<MessageDetail, "folder_id" | "uid">): string {
  return `/messages/${encodeURIComponent(message.folder_id)}/${message.uid}/raw`;
}

/**
 * Save a message as a `.eml` file: the server's source, named by the server
 * after the subject.
 */
export function useDownloadEml(): (message: MessageDetail) => void {
  const t = useTranslations("reader.actions");
  return useCallback(
    (message: MessageDetail) => {
      apiDownload(rawMessagePath(message)).catch((e: Error) => toast.error(t("downloadEmlFailed", { error: e.message })));
    },
    [t],
  );
}
