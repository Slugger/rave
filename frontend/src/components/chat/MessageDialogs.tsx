"use client";

import { useMemo, useState, type FormEvent } from "react";
import { AlertDialog, Dialog } from "radix-ui";
import { Loader2, Mail, MessageCircle, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DateTimeField } from "@/components/calendar/DateTimeField";
import { useChatRooms } from "@/hooks/useChat";
import { defaultTaskList, rememberTaskList, useTaskLists } from "@/hooks/useTasks";
import { fromLocalInputValue } from "@/lib/snooze";
import { filterRooms, roomTitle } from "@/lib/chat";
import { useTranslations } from "@/lib/i18n";
import type { ChatMessage, ChatRoom } from "@/types/chat";
import { NetworkBadge, RoomAvatar } from "./RoomList";

const contentClass =
  "fixed left-1/2 top-1/2 z-50 flex max-h-[85vh] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 flex-col rounded-xl border border-border bg-background p-5 shadow-2xl";

/** Forward a message: to another chat (picked from the list, most recent first), or as a new mail. */
export function ForwardDialog({
  from,
  onClose,
  onChat,
  onMail,
}: {
  from: ChatRoom;
  onClose: () => void;
  onChat: (room: ChatRoom) => void;
  onMail: () => void;
}) {
  const t = useTranslations("chat");
  const [step, setStep] = useState<"choose" | "rooms">("choose");
  const [query, setQuery] = useState("");
  const rooms = useChatRooms(step === "rooms");
  const list = filterRooms((rooms.data?.rooms ?? []).filter((r) => r.id !== from.id), null, query).slice(0, 50);
  return (
    <Dialog.Root open onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
        <Dialog.Content data-testid="chat-forward" className={contentClass}>
          <Dialog.Title className="text-lg font-semibold">{step === "rooms" ? t("shareChooseChat") : t("forwardTitle")}</Dialog.Title>
          <Dialog.Description className="mb-3 text-sm text-muted-foreground">{t("forwardDescription")}</Dialog.Description>
          {step === "choose" ? (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={onMail}
                data-testid="chat-forward-mail"
                className="flex flex-col items-center gap-2 rounded-lg border border-border p-4 text-sm font-medium hover:bg-accent"
              >
                <Mail className="size-6" aria-hidden />
                {t("shareNewMail")}
              </button>
              <button
                type="button"
                onClick={() => setStep("rooms")}
                data-testid="chat-forward-chat"
                className="flex flex-col items-center gap-2 rounded-lg border border-border p-4 text-sm font-medium hover:bg-accent"
              >
                <MessageCircle className="size-6" aria-hidden />
                {t("forwardToChat")}
              </button>
            </div>
          ) : (
            <>
              <div className="relative mb-2">
                <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                <input
                  autoFocus
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t("shareSearch")}
                  aria-label={t("shareSearch")}
                  className="w-full rounded-md border border-border bg-background py-1.5 pl-8 pr-2 text-sm outline-none focus:ring-2 focus:ring-primary/50"
                />
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto" role="listbox" aria-label={t("shareChooseChat")}>
                {list.length === 0 && !rooms.isLoading && <p className="p-3 text-sm text-muted-foreground">{t("shareNoRooms")}</p>}
                {list.map((room) => (
                  <button
                    key={room.id}
                    type="button"
                    role="option"
                    aria-selected={false}
                    data-testid="chat-forward-room"
                    onClick={() => onChat(room)}
                    className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left hover:bg-accent"
                  >
                    <RoomAvatar room={room} className="size-8" />
                    <span className="min-w-0 flex-1 truncate text-sm">{roomTitle(room)}</span>
                    <NetworkBadge network={room.network} server={room.homeserver} />
                  </button>
                ))}
              </div>
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

const fieldClass =
  "h-9 w-full rounded-md border border-input bg-background px-2 text-sm text-foreground outline-none focus:border-ring focus:ring-[3px] focus:ring-ring/50 dark:bg-input/30";

/** What a task made from a message is. */
export interface ChatTaskDraft {
  title: string;
  /** A time (with a reminder then), or null. */
  due: Date | null;
  listId: number;
}

/** "Make a task" from a message: its title (the text's first line), an optional time with a reminder, and the list. */
export function TaskDialog({ title, busy, onClose, onCreate }: { title: string; busy: boolean; onClose: () => void; onCreate: (d: ChatTaskDraft) => void }) {
  const t = useTranslations("chat");
  const tt = useTranslations("tasks");
  const tc = useTranslations("common");
  const { data } = useTaskLists();
  const lists = useMemo(() => (data?.lists ?? []).filter((l) => l.can_write), [data]);
  const [name, setName] = useState(title);
  const [due, setDue] = useState("");
  const [listId, setListId] = useState<number | null>(null);
  const chosen = listId ?? defaultTaskList(lists)?.id ?? null;
  const at = due ? fromLocalInputValue(due) : null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || chosen === null || (due && !at)) return;
    rememberTaskList(chosen);
    onCreate({ title: name.trim(), due: at, listId: chosen });
  };
  return (
    <Dialog.Root open onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
        <Dialog.Content data-testid="chat-task-dialog" className={contentClass}>
          <Dialog.Title className="text-base font-semibold">{t("makeTask")}</Dialog.Title>
          <Dialog.Description className="sr-only">{t("taskLinksBack")}</Dialog.Description>
          <form onSubmit={submit} className="mt-3 space-y-3">
            <div className="space-y-1">
              <Label htmlFor="chat-task-name">{tt("title")}</Label>
              <Input id="chat-task-name" autoFocus value={name} maxLength={1000} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="flex flex-wrap gap-2">
              <div className="min-w-44 flex-1 space-y-1">
                <Label htmlFor="chat-task-due">{t("remindAt")}</Label>
                <DateTimeField id="chat-task-due" value={due} onChange={setDue} />
              </div>
              <div className="min-w-36 flex-1 space-y-1">
                <Label htmlFor="chat-task-list">{tt("list")}</Label>
                <select id="chat-task-list" className={fieldClass} value={chosen === null ? "" : String(chosen)} onChange={(e) => setListId(Number(e.target.value))}>
                  {lists.map((l) => (
                    <option key={l.id} value={String(l.id)}>
                      {l.account ? `${l.name} · ${l.account}` : l.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <MessageCircle className="size-3.5" />
              {t("taskLinksBack")}
            </p>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={onClose}>
                {tc("cancel")}
              </Button>
              <Button type="submit" disabled={!name.trim() || chosen === null || busy || (!!due && !at)} data-testid="chat-task-create">
                {busy && <Loader2 className="size-4 animate-spin" />}
                {t("makeTask")}
              </Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** "Delete message?" for everyone in the chat. */
export function DeleteMessageDialog({ m, onClose, onDelete }: { m: ChatMessage; onClose: () => void; onDelete: () => void }) {
  const t = useTranslations("chat");
  const tc = useTranslations("common");
  return (
    <AlertDialog.Root open onOpenChange={(o) => !o && onClose()}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-50 bg-black/40" />
        <AlertDialog.Content data-testid="chat-delete-dialog" className={contentClass}>
          <AlertDialog.Title className="text-base font-semibold">{t("deleteTitle")}</AlertDialog.Title>
          <AlertDialog.Description className="mt-2 text-sm text-muted-foreground">{t("deleteDescription")}</AlertDialog.Description>
          {m.body && <p className="mt-3 line-clamp-3 rounded-md border-l-2 border-border bg-muted/40 px-2 py-1 text-sm">{m.body}</p>}
          <div className="mt-4 flex justify-end gap-2">
            <AlertDialog.Cancel asChild>
              <Button variant="outline">{tc("cancel")}</Button>
            </AlertDialog.Cancel>
            <AlertDialog.Action asChild>
              <Button variant="destructive" onClick={onDelete} data-testid="chat-delete-confirm">
                {t("delete")}
              </Button>
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
