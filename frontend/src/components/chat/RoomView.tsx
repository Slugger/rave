"use client";

import { Fragment, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { ChevronLeft, Loader2, SendHorizontal } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { TIMELINE_PAGE, useChatTimeline, useMarkChatRead, useSendChatMessage } from "@/hooks/useChat";
import { roomTitle } from "@/lib/chat";
import { formatDayLabel, formatTime } from "@/lib/i18n/format";
import { useTranslations } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { ChatMessage, ChatRoom } from "@/types/chat";
import { MessageBody } from "./MessageBody";
import { NetworkBadge, RoomAvatar } from "./RoomList";

/** Closer to the top than this (px) loads older messages. */
const LOAD_OLDER_AT = 48;
/** Closer to the bottom than this (px) follows new messages. */
const STICK_TO_BOTTOM = 80;

interface Pending {
  key: number;
  body: string;
  failed: boolean;
}

const dayKey = (ts: number) => new Date(ts).toDateString();

function Bubble({ m, group, showSender }: { m: ChatMessage; group: boolean; showSender: boolean }) {
  const t = useTranslations("chat");
  const readable = m.body !== null && m.kind === "message";
  return (
    <div className={cn("flex flex-col", m.own ? "items-end" : "items-start")} data-testid="chat-message" data-own={m.own}>
      {group && !m.own && showSender && (
        <span className="mb-0.5 px-1 text-xs font-medium text-muted-foreground">{m.sender_name || m.sender}</span>
      )}
      <div
        className={cn(
          "max-w-[85%] rounded-2xl px-3 py-1.5 text-sm md:max-w-[70%]",
          m.own ? "rounded-br-sm bg-primary text-primary-foreground" : "rounded-bl-sm bg-muted text-foreground",
        )}
      >
        {readable ? (
          <MessageBody body={m.body ?? ""} formatted={m.formatted} />
        ) : (
          <span className="italic opacity-80">{m.body === null ? t("unreadable") : t("unsupported")}</span>
        )}
        <div className={cn("mt-0.5 text-right text-[10px]", m.own ? "text-primary-foreground/70" : "text-muted-foreground")}>
          {formatTime(new Date(m.ts))}
        </div>
      </div>
    </div>
  );
}

/**
 * One chat: the timeline (own messages on the right, the others on the left
 * with the sender's name in groups; older ones load when scrolled to the
 * top) and the composer (Enter sends, Shift+Enter is a new line). What is
 * shown is marked read.
 */
export function RoomView({ room, onBack }: { room: ChatRoom; onBack?: () => void }) {
  const t = useTranslations("chat");
  const [back, setBack] = useState(TIMELINE_PAGE);
  const timeline = useChatTimeline(room.id, back);
  const messages = timeline.data?.messages ?? [];
  const send = useSendChatMessage(room.id);
  const markRead = useMarkChatRead();
  const [text, setText] = useState("");
  const [pending, setPending] = useState<Pending[]>([]);
  const nextKey = useRef(0);
  const scroller = useRef<HTMLDivElement>(null);
  const edges = useRef<{ first: string | null; last: string | null; height: number; top: number } | null>(null);
  const atBottom = useRef(true);

  const firstId = messages[0]?.event_id ?? null;
  const lastId = messages[messages.length - 1]?.event_id ?? null;

  // Keep the view still when older messages come in above; follow new ones at the bottom.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const prev = edges.current;
    if (prev && prev.first !== firstId && prev.last === lastId) {
      el.scrollTop = el.scrollHeight - prev.height + prev.top;
    } else if (!prev || atBottom.current) {
      el.scrollTop = el.scrollHeight;
    }
    edges.current = { first: firstId, last: lastId, height: el.scrollHeight, top: el.scrollTop };
  }, [firstId, lastId, pending.length]);

  // Read up to the newest message shown.
  const marked = useRef<string | null>(null);
  const markReadMutate = markRead.mutate;
  useEffect(() => {
    if (!lastId || marked.current === lastId) return;
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    marked.current = lastId;
    markReadMutate({ room: room.id, eventId: lastId });
  }, [lastId, room.id, markReadMutate]);

  const canLoadOlder = !!timeline.data?.prev_available;
  const loadingOlder = timeline.isFetching && timeline.isPlaceholderData;
  const loadOlder = () => {
    if (canLoadOlder && !timeline.isFetching) setBack((b) => b + TIMELINE_PAGE);
  };

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < STICK_TO_BOTTOM;
    if (edges.current) edges.current = { ...edges.current, height: el.scrollHeight, top: el.scrollTop };
    if (el.scrollTop < LOAD_OLDER_AT) loadOlder();
  };

  // A sent message shows as pending until the timeline has it.
  const ownBodies = messages.filter((m) => m.own).map((m) => m.body);
  const shownPending = pending.filter((p) => p.failed || !ownBodies.includes(p.body));

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    const body = text.trim();
    if (!body) return;
    const key = nextKey.current++;
    setPending((p) => [...p, { key, body, failed: false }]);
    setText("");
    atBottom.current = true;
    send.mutate(body, {
      onError: (err) => {
        setPending((p) => p.map((x) => (x.key === key ? { ...x, failed: true } : x)));
        toast.error(t("sendFailed", { error: err.message }));
      },
    });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col" aria-label={roomTitle(room)} data-testid="chat-room-view">
      <div className="flex items-center gap-2 border-b border-border px-3 py-2">
        {onBack && (
          <Button variant="ghost" size="icon" aria-label={t("back")} onClick={onBack}>
            <ChevronLeft className="size-5" />
          </Button>
        )}
        <RoomAvatar room={room} className="size-8" />
        <h2 className="min-w-0 truncate text-sm font-semibold">{roomTitle(room)}</h2>
        <NetworkBadge network={room.network} />
      </div>

      <div ref={scroller} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto px-3 py-3" data-testid="chat-timeline">
        {timeline.isLoading ? (
          <div className="flex justify-center p-6">
            <Loader2 className="size-5 animate-spin text-muted-foreground" />
          </div>
        ) : timeline.isError && !timeline.data ? (
          <p className="p-6 text-center text-sm text-destructive">{t("loadFailed")}</p>
        ) : (
          <div className="flex flex-col gap-1.5">
            {canLoadOlder ? (
              <div className="flex justify-center pb-2">
                <Button variant="ghost" size="sm" onClick={loadOlder} disabled={timeline.isFetching}>
                  {loadingOlder && <Loader2 className="size-3.5 animate-spin" />}
                  {loadingOlder ? t("loadingOlder") : t("loadOlder")}
                </Button>
              </div>
            ) : (
              messages.length > 0 && <p className="pb-2 text-center text-xs text-muted-foreground">{t("beginning")}</p>
            )}
            {messages.map((m, i) => {
              const prev = messages[i - 1];
              const newDay = !prev || dayKey(prev.ts) !== dayKey(m.ts);
              return (
                <Fragment key={m.event_id}>
                  {newDay && (
                    <div className="py-1 text-center text-xs font-medium text-muted-foreground">{formatDayLabel(new Date(m.ts))}</div>
                  )}
                  <Bubble m={m} group={room.is_group} showSender={newDay || !prev || prev.sender !== m.sender} />
                </Fragment>
              );
            })}
            {shownPending.map((p) => (
              <div key={`p${p.key}`} className="flex flex-col items-end" data-testid="chat-pending">
                <div
                  className={cn(
                    "max-w-[85%] rounded-2xl rounded-br-sm px-3 py-1.5 text-sm md:max-w-[70%]",
                    p.failed ? "bg-destructive/15 text-destructive" : "bg-primary/60 text-primary-foreground",
                  )}
                >
                  <div className="whitespace-pre-wrap break-words">{p.body}</div>
                  <div className="mt-0.5 text-right text-[10px] opacity-80">{p.failed ? t("notSent") : t("sending")}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <form onSubmit={submit} className="flex items-end gap-2 border-t border-border p-2">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          rows={1}
          placeholder={t("composerPlaceholder")}
          aria-label={t("composerPlaceholder")}
          className="max-h-40 min-h-9 flex-1 resize-none rounded-md border border-border bg-background px-3 py-2 text-sm [field-sizing:content] focus:outline-none focus:ring-2 focus:ring-primary/50"
        />
        <Button type="submit" size="icon" aria-label={t("send")} disabled={!text.trim()}>
          <SendHorizontal className="size-4" />
        </Button>
      </form>
    </section>
  );
}
