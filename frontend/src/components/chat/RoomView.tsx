"use client";

import { Fragment, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { ChevronLeft, File, Film, Image as ImageIcon, Loader2, Music, SendHorizontal } from "lucide-react";
import { ChatMediaView } from "./ChatMedia";
import { AttachButton, useChatFiles } from "./ChatFiles";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { TIMELINE_PAGE, useChatTimeline, useChatViewing, useMarkChatRead, useSendChatMessage } from "@/hooks/useChat";
import { useDisplayPreferences } from "@/hooks/useDisplayPreferences";
import { avatarColor, avatarInitial } from "@/lib/avatar";
import { chatLayoutFor, roomTitle, type ChatLayout } from "@/lib/chat";
import { formatDayLabel, formatTime } from "@/lib/i18n/format";
import { useTranslations } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { ChatMessage, ChatRoom } from "@/types/chat";
import { MessageBody } from "./MessageBody";
import { NetworkBadge, RoomAvatar } from "./RoomList";
import { useShownLabel } from "./useShownLabel";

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
/** In the compact layout a pause this long (ms) starts a new run with a header. */
const RUN_GAP = 10 * 60 * 1000;

const MEDIA_ICONS: Record<string, typeof File> = { "m.image": ImageIcon, "m.video": Film, "m.audio": Music };

/** A message's content: its text, the file (picture, player or file card, then the caption), or a label. */
function MessageContent({ m, room }: { m: ChatMessage; room: string }) {
  const labelOf = useShownLabel();
  const label = labelOf(m);
  if (label === null) return <MessageBody body={m.body ?? ""} formatted={m.formatted} />;
  if ((m.kind === "media" || m.kind === "sticker") && m.media && m.event_id) {
    return (
      <div data-testid="chat-media" data-msgtype={m.media.msgtype}>
        <ChatMediaView room={room} m={m} />
        {m.kind === "media" && m.body && (
          <div className="mt-1">
            <MessageBody body={m.body} formatted={m.formatted} />
          </div>
        )}
      </div>
    );
  }
  if (m.kind === "media") {
    const Icon = MEDIA_ICONS[m.msgtype ?? ""] ?? File;
    const named = m.msgtype !== "m.file" && m.filename;
    return (
      <div data-testid="chat-media" data-msgtype={m.msgtype ?? ""}>
        <div className="flex min-w-0 items-center gap-2 rounded-md bg-black/5 px-2 py-1.5 dark:bg-white/10">
          <Icon className="size-4 shrink-0 opacity-70" aria-hidden />
          <span className="min-w-0 truncate">
            <span className="font-medium">{label}</span>
            {named && <span className="opacity-70"> · {m.filename}</span>}
          </span>
        </div>
        {m.body && (
          <div className="mt-1">
            <MessageBody body={m.body} formatted={m.formatted} />
          </div>
        )}
      </div>
    );
  }
  return <span className="italic opacity-80">{label}</span>;
}

/** Bubbles: own messages on the right with an accent tint, the others on the left (sender name in groups). */
function Bubble({ m, room, group, showSender }: { m: ChatMessage; room: string; group: boolean; showSender: boolean }) {
  return (
    <div className={cn("flex flex-col", m.own ? "items-end" : "items-start")} data-testid="chat-message" data-own={m.own}>
      {group && !m.own && showSender && (
        <span className="mb-0.5 px-1 text-xs font-medium text-muted-foreground">{m.sender_name || m.sender}</span>
      )}
      <div
        className={cn(
          "max-w-[85%] rounded-2xl px-3 py-1.5 text-sm text-foreground md:max-w-[70%]",
          m.own ? "rounded-br-sm bg-primary/15" : "rounded-bl-sm bg-muted",
        )}
      >
        <MessageContent m={m} room={room} />
        <div className="mt-0.5 text-right text-[10px] text-muted-foreground">{formatTime(new Date(m.ts))}</div>
      </div>
    </div>
  );
}

/** Compact: every message on the left; the first of a run gets the sender's circle, name and time. */
function CompactRow({ m, room, header }: { m: ChatMessage; room: string; header: boolean }) {
  const name = m.sender_name || m.sender;
  return (
    <div className={cn("flex gap-2.5", header && "mt-2")} data-testid="chat-message" data-own={m.own}>
      {header ? (
        <span
          aria-hidden
          className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white"
          style={{ background: avatarColor(m.sender) }}
        >
          {avatarInitial(name, m.sender)}
        </span>
      ) : (
        <span className="w-8 shrink-0" aria-hidden />
      )}
      <div className="min-w-0 flex-1 text-sm">
        {header && (
          <div className="flex items-baseline gap-2" data-testid="chat-run-header">
            <span className="truncate font-semibold">{name}</span>
            <span className="shrink-0 text-xs text-muted-foreground">{formatTime(new Date(m.ts))}</span>
          </div>
        )}
        <div title={header ? undefined : formatTime(new Date(m.ts))}>
          <MessageContent m={m} room={room} />
        </div>
      </div>
    </div>
  );
}

/**
 * One chat: the timeline (bubbles, or compact runs per sender: Settings →
 * Chat → Message layout, by default per network; older messages load when
 * scrolled to the top) and the composer (Enter sends, Shift+Enter is a new
 * line). What is shown is marked read.
 */
export function RoomView({ room, onBack }: { room: ChatRoom; onBack?: () => void }) {
  const t = useTranslations("chat");
  const { data: prefs } = useDisplayPreferences();
  const layout: ChatLayout = chatLayoutFor(prefs?.chat_layout, room.network);
  const [back, setBack] = useState(TIMELINE_PAGE);
  const timeline = useChatTimeline(room.id, back);
  const messages = timeline.data?.messages ?? [];
  const send = useSendChatMessage(room.id);
  const markRead = useMarkChatRead();
  useChatViewing(room.id);
  const [text, setText] = useState("");
  const [pending, setPending] = useState<Pending[]>([]);
  const nextKey = useRef(0);
  const scroller = useRef<HTMLDivElement>(null);
  const edges = useRef<{ first: string | null; last: string | null; height: number; top: number } | null>(null);
  const atBottom = useRef(true);
  const files = useChatFiles(room, () => {
    atBottom.current = true;
  });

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
  }, [firstId, lastId, pending.length, files.pending.length]);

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
    <section
      className="relative flex min-h-0 min-w-0 flex-1 flex-col"
      aria-label={roomTitle(room)}
      data-testid="chat-room-view"
      {...files.dropProps}
    >
      {files.dragging && (
        <div
          className="pointer-events-none absolute inset-2 z-10 flex items-center justify-center rounded-xl border-2 border-dashed border-primary bg-background/80 text-sm font-medium"
          data-testid="chat-drop-hint"
        >
          {t("dropFiles")}
        </div>
      )}
      <div className="flex items-center gap-2 border-b border-border px-3 py-2">
        {onBack && (
          <Button variant="ghost" size="icon" aria-label={t("back")} onClick={onBack}>
            <ChevronLeft className="size-5" />
          </Button>
        )}
        <RoomAvatar room={room} className="size-8" />
        <h2 className="min-w-0 truncate text-sm font-semibold">{roomTitle(room)}</h2>
        <NetworkBadge network={room.network} server={room.homeserver} />
      </div>
      {room.account === "external" && (timeline.data?.utd ?? 0) > 0 && (
        <p className="border-b border-border bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground" data-testid="chat-utd-hint">
          {t("utdHint")}
        </p>
      )}

      <div
        ref={scroller}
        onScroll={onScroll}
        className="min-h-0 flex-1 overflow-y-auto px-3 py-3"
        data-testid="chat-timeline"
        data-layout={layout}
      >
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
              const newRun = newDay || prev.sender !== m.sender || m.ts - prev.ts > RUN_GAP;
              return (
                <Fragment key={m.event_id}>
                  {newDay && (
                    <div className="py-1 text-center text-xs font-medium text-muted-foreground">{formatDayLabel(new Date(m.ts))}</div>
                  )}
                  {layout === "bubbles" ? (
                    <Bubble m={m} room={room.id} group={room.is_group} showSender={newDay || prev.sender !== m.sender} />
                  ) : (
                    <CompactRow m={m} room={room.id} header={newRun} />
                  )}
                </Fragment>
              );
            })}
            {shownPending.map((p) =>
              layout === "bubbles" ? (
                <div key={`p${p.key}`} className="flex flex-col items-end" data-testid="chat-pending">
                  <div
                    className={cn(
                      "max-w-[85%] rounded-2xl rounded-br-sm px-3 py-1.5 text-sm md:max-w-[70%]",
                      p.failed ? "bg-destructive/15 text-destructive" : "bg-primary/10 text-foreground/80",
                    )}
                  >
                    <div className="whitespace-pre-wrap break-words">{p.body}</div>
                    <div className="mt-0.5 text-right text-[10px] opacity-80">{p.failed ? t("notSent") : t("sending")}</div>
                  </div>
                </div>
              ) : (
                <div key={`p${p.key}`} className="flex gap-2.5 text-sm" data-testid="chat-pending">
                  <span className="w-8 shrink-0" aria-hidden />
                  <div className={cn("min-w-0 flex-1", p.failed ? "text-destructive" : "text-foreground/70")}>
                    <div className="whitespace-pre-wrap break-words">{p.body}</div>
                    <div className="text-[10px] opacity-80">{p.failed ? t("notSent") : t("sending")}</div>
                  </div>
                </div>
              ),
            )}
            {files.pending.map((p) => (
              <div
                key={`f${p.key}`}
                className={cn("flex", layout === "bubbles" ? "justify-end" : "pl-10")}
                data-testid="chat-pending-file"
              >
                <div
                  className={cn(
                    "flex max-w-[85%] items-center gap-2 rounded-lg px-3 py-1.5 text-sm md:max-w-[70%]",
                    p.failed ? "bg-destructive/15 text-destructive" : "bg-primary/10 text-foreground/80",
                  )}
                >
                  {p.failed ? <File className="size-4 shrink-0" aria-hidden /> : <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden />}
                  <span className="min-w-0 truncate">{p.name}</span>
                  <span className="shrink-0 text-[10px] opacity-80">{p.failed ? t("notSent") : t("sending")}</span>
                  {p.failed && (
                    <button type="button" className="shrink-0 text-xs underline" onClick={() => files.dismiss(p.key)}>
                      {t("dismiss")}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <form onSubmit={submit} className="flex items-end gap-2 border-t border-border p-2">
        <AttachButton onFiles={files.addFiles} />
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          onPaste={files.onPaste}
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
