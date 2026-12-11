"use client";

import { MessageCircle } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { CHAT_ROOMS_KEY, fetchRooms, useChatConnected } from "@/hooks/useChat";
import { useChatLinks } from "@/hooks/useChatLinks";
import { useTranslations } from "@/lib/i18n";
import { useUiStore } from "@/stores/useUiStore";
import type { ChatLink, ChatRoomsResponse } from "@/types/chat";

/** The chat with one person of `links` (a chat with one, of a linked person), most recent first. */
export function chatOfLinks(rooms: ChatRoomsResponse | undefined, links: ChatLink[]): string | null {
  const people = new Set(links.map((l) => l.user_id));
  const found = (rooms?.rooms ?? [])
    .filter((r) => !r.is_group && r.partner && people.has(r.partner))
    .sort((a, b) => (b.ts ?? 0) - (a.ts ?? 0));
  return found[0]?.id ?? null;
}

/**
 * A contact's "Open chat": shown when someone in chats is linked to the
 * contact (a chat's menu → Link to contact…); opens the most recent chat with
 * them.
 */
export function ContactChatButton({ contactId }: { contactId: string }) {
  const t = useTranslations("contacts");
  const tc = useTranslations("chat");
  const connected = useChatConnected();
  const links = useChatLinks(connected);
  const qc = useQueryClient();
  const mine = (links.data ?? []).filter((l) => l.contact_id === contactId);
  if (!connected || mine.length === 0) return null;
  const open = async () => {
    const rooms = await qc.fetchQuery({ queryKey: CHAT_ROOMS_KEY, queryFn: fetchRooms, staleTime: 30_000 }).catch(() => undefined);
    const room = chatOfLinks(rooms, mine);
    if (!room) {
      toast(tc("linkNoChat"));
      return;
    }
    const ui = useUiStore.getState();
    ui.setChatRoom(room);
    if (ui.viewMode !== "chat") ui.setViewMode("chat");
  };
  return (
    <Button variant="ghost" size="icon-sm" onClick={open} className="text-muted-foreground" title={t("card.openChat")} aria-label={t("card.openChat")} data-testid="contact-open-chat">
      <MessageCircle className="size-4" />
    </Button>
  );
}
