"use client";

import { useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import { toast } from "sonner";
import { useSendChatFile, type ChatFileOptions } from "@/hooks/useChat";
import { ApiRequestError } from "@/lib/apiErrors";
import { checkChatFile, type FileRefusal } from "@/lib/chatMedia";
import { formatFileSize } from "@/lib/i18n/format";
import { useTranslations } from "@/lib/i18n";
import type { ChatRoom } from "@/types/chat";

/** A file on its way, shown in the timeline until the server has sent it. */
export interface PendingFile {
  key: number;
  name: string;
  failed: boolean;
  /** Sent in this thread (null: the room). */
  thread: string | null;
}

const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files");

/**
 * Sending files to a room: what the composer staged (picked, taken with the
 * camera, recorded, pasted, dropped or shared). Each is checked against what
 * the room's network takes (its room features) and this server's limit
 * before it is staged, then sent one after another; a refusal or failure
 * names the file.
 */
export function useChatFiles(room: ChatRoom, onQueued?: () => void) {
  const t = useTranslations("chat");
  const send = useSendChatFile(room.id);
  const [pending, setPending] = useState<PendingFile[]>([]);
  const [dragging, setDragging] = useState(false);
  const nextKey = useRef(0);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const sendAsync = send.mutateAsync;

  const refusalText = (name: string, r: FileRefusal) =>
    r.reason === "tooLarge" ? t("fileTooLarge", { name, max: formatFileSize(r.max) }) : t("fileNotAllowed", { name });

  /** The files this room takes; a toast names each one it does not. */
  const accept = (files: File[], voice = false): File[] =>
    files.filter((file) => {
      const refusal = checkChatFile(room.features, file, voice);
      if (refusal) toast.error(refusalText(file.name, refusal));
      return !refusal;
    });

  const addFiles = (files: File[], options?: ChatFileOptions) => {
    for (const file of accept(files, !!options?.voice)) {
      const key = nextKey.current++;
      setPending((p) => [...p, { key, name: file.name, failed: false, thread: options?.thread ?? null }]);
      onQueued?.();
      queue.current = queue.current.then(async () => {
        try {
          await sendAsync({ file, options });
          setPending((p) => p.filter((x) => x.key !== key));
        } catch (err) {
          setPending((p) => p.map((x) => (x.key === key ? { ...x, failed: true } : x)));
          const code = err instanceof ApiRequestError ? err.code : undefined;
          if (code === "CHAT_FILE_NOT_ALLOWED") toast.error(t("fileNotAllowed", { name: file.name }));
          else if (code === "CHAT_FILE_TOO_LARGE") toast.error(t("fileTooLargeServer", { name: file.name }));
          else toast.error(t("sendFileFailed", { name: file.name, error: err instanceof Error ? err.message : String(err) }));
        }
      });
    }
  };

  const dismiss = (key: number) => setPending((p) => p.filter((x) => x.key !== key));

  return { pending, addFiles, accept, dragging, setDragging, dismiss };
}

/** Pasted files (null: a plain paste, left to the text field). */
export function pastedFiles(e: ClipboardEvent): File[] | null {
  const files = Array.from(e.clipboardData?.files ?? []);
  if (files.length === 0) return null;
  e.preventDefault();
  return files;
}

/** Dropping files on an area: shows the hint while dragging, hands the files over. */
export function dropHandlers(setDragging: (on: boolean) => void, onFiles: (files: File[]) => void) {
  return {
    onDragOver: (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setDragging(true);
    },
    onDragLeave: (e: DragEvent) => {
      if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
      setDragging(false);
    },
    onDrop: (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setDragging(false);
      onFiles(Array.from(e.dataTransfer.files));
    },
  };
}
