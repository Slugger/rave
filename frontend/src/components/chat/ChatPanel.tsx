"use client";

import { useEffect } from "react";
import { MessageCircle } from "lucide-react";
import { chatIsOn, useChatRooms, useChatState } from "@/hooks/useChat";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useTranslations } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/useUiStore";
import { Invites } from "./Invites";
import { RoomList } from "./RoomList";
import { RoomView } from "./RoomView";

/**
 * The chat view: the chats beside the open one. On a phone one at a time,
 * like mail: list → chat, with a back arrow (#/chat → #/chat/<room>).
 */
export function ChatPanel() {
  const t = useTranslations("chat");
  const isMobile = useIsMobile();
  const roomId = useUiStore((s) => s.chatRoomId);
  const setRoom = useUiStore((s) => s.setChatRoom);
  const setViewMode = useUiStore((s) => s.setViewMode);
  const state = useChatState();
  const connected = chatIsOn(state.data);
  // A #/chat link on a server without chat, or with chat turned off: mail instead.
  const unavailable = !state.isPending && !connected;
  useEffect(() => {
    if (unavailable) setViewMode("mail");
  }, [unavailable, setViewMode]);
  const { data, isLoading, isError } = useChatRooms(connected);
  const rooms = data?.rooms ?? [];
  const room = rooms.find((r) => r.id === roomId) ?? null;

  if (!connected) return null;

  const showList = !isMobile || !room;
  const showRoom = !isMobile || !!room;

  return (
    <div className="flex h-full min-w-0 flex-1" data-testid="chat-panel">
      {showList && (
        <div className={cn("flex min-h-0 flex-col border-r border-border", isMobile ? "w-full" : "w-[320px] shrink-0")}>
          <Invites invites={data?.invite_list ?? []} />
          <RoomList rooms={rooms} loading={isLoading} error={isError} activeId={roomId} onOpen={setRoom} />
        </div>
      )}
      {showRoom &&
        (room ? (
          <RoomView key={room.id} room={room} onBack={isMobile ? () => setRoom(null) : undefined} />
        ) : (
          <div className="flex min-w-0 flex-1 flex-col items-center justify-center gap-2 text-muted-foreground">
            <MessageCircle className="size-8" aria-hidden />
            <p className="text-sm">{t("selectRoom")}</p>
          </div>
        ))}
    </div>
  );
}
