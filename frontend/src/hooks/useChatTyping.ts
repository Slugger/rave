import { useEffect, useRef } from "react";
import { apiPut } from "@/lib/api";
import { TypingNotifier } from "@/lib/chatTyping";
import { useDisplayPreferences } from "@/hooks/useDisplayPreferences";

/**
 * The composer's typing notice for a room (see TypingNotifier): `text` is the
 * field's text, `active` false while editing a message (an edit is not a new
 * message on its way). Stops when the room changes or the composer goes; the
 * returned `stop` is for a sent message and a field left.
 */
export function useTypingNotice(room: string, text: string, active: boolean): { stop: () => void } {
  const { data: prefs } = useDisplayPreferences();
  const enabled = active && prefs?.chat_send_typing !== false;
  const notifier = useRef<TypingNotifier | null>(null);

  // A notifier per room: the old one's stop goes to the old room.
  useEffect(() => {
    const n = new TypingNotifier((typing) => {
      // A hint only: failures (offline, the demo's limit) are not shown.
      apiPut(`/chat/rooms/${encodeURIComponent(room)}/typing`, { typing }).catch(() => {});
    });
    notifier.current = n;
    return () => n.stop();
  }, [room]);

  useEffect(() => {
    const n = notifier.current;
    if (!n) return;
    n.enabled = enabled;
    if (!enabled) n.stop();
  }, [enabled, room]);

  // Only what the user types: text the field starts with (a share, a draft) is not typing.
  const previous = useRef(text);
  useEffect(() => {
    if (text === previous.current) return;
    previous.current = text;
    notifier.current?.input(text.trim() !== "");
  }, [text, room]);

  return { stop: () => notifier.current?.stop() };
}
