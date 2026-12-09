"use client";

import { useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import { Paperclip } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useSendChatFile } from "@/hooks/useChat";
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
}

const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files");

/**
 * Sending files to a room: from the attach button, pasted or dropped. Each
 * is checked against what the room's network takes (its room features) and
 * this server's limit before it goes up, then sent one after another; a
 * refusal or failure names the file.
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

  const addFiles = (files: File[]) => {
    for (const file of files) {
      const refusal = checkChatFile(room.features, file);
      if (refusal) {
        toast.error(refusalText(file.name, refusal));
        continue;
      }
      const key = nextKey.current++;
      setPending((p) => [...p, { key, name: file.name, failed: false }]);
      onQueued?.();
      queue.current = queue.current.then(async () => {
        try {
          await sendAsync(file);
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

  const onPaste = (e: ClipboardEvent) => {
    const files = Array.from(e.clipboardData?.files ?? []);
    if (files.length === 0) return;
    e.preventDefault();
    addFiles(files);
  };

  const dropProps = {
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
      addFiles(Array.from(e.dataTransfer.files));
    },
  };

  const dismiss = (key: number) => setPending((p) => p.filter((x) => x.key !== key));

  return { pending, addFiles, onPaste, dropProps, dragging, dismiss };
}

/** The composer's paperclip: pick files to send. */
export function AttachButton({ onFiles }: { onFiles: (files: File[]) => void }) {
  const t = useTranslations("chat");
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        data-testid="chat-file-input"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (files.length) onFiles(files);
        }}
      />
      <Button type="button" variant="ghost" size="icon" aria-label={t("attach")} title={t("attach")} onClick={() => input.current?.click()}>
        <Paperclip className="size-4" />
      </Button>
    </>
  );
}
