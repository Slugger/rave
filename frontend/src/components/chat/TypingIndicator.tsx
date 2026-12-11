"use client";

import { useTranslations } from "@/lib/i18n";
import { typingText, useTypingUsers } from "@/lib/chatTyping";

/** Three dots that pulse one after another. */
function Dots() {
  return (
    <span className="inline-flex items-center gap-0.5" aria-hidden>
      {[0, 150, 300].map((delay) => (
        <span key={delay} className="h-1 w-1 animate-pulse rounded-full bg-current" style={{ animationDelay: `${delay}ms` }} />
      ))}
    </span>
  );
}

/** "Anna is typing…" above the composer, while someone in the room is. */
export function TypingLine({ room }: { room: string }) {
  const t = useTranslations("chat");
  const users = useTypingUsers(room);
  const text = typingText(users, (key, values) => t(key, values));
  return (
    <div aria-live="polite" className="px-4 text-xs text-muted-foreground" data-testid="chat-typing">
      {text && (
        <div className="flex items-center gap-1.5 truncate pb-0.5">
          <Dots />
          <span className="truncate">{text}</span>
        </div>
      )}
    </div>
  );
}

/** "typing…" in a chat list row instead of its last message, while someone in the room is. */
export function useRowTyping(room: string): string | null {
  const t = useTranslations("chat");
  return useTypingUsers(room).length > 0 ? t("typingShort") : null;
}

export function RowTyping({ text }: { text: string }) {
  return (
    <span className="inline-flex items-center gap-1 text-primary" data-testid="chat-row-typing">
      <Dots />
      <span className="truncate">{text}</span>
    </span>
  );
}
