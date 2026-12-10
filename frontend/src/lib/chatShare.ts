/**
 * Something shared to Rave can go to a chat as well as to a new mail: when
 * chat is on, the person chooses (components/chat/ShareToChat); otherwise
 * it opens a new mail as before.
 */
import { apiGet } from "@/lib/api";
import { chatIsOn } from "@/hooks/useChat";
import { useChatShareStore, type SharedForChat } from "@/stores/useChatShareStore";
import type { ChatState } from "@/types/chat";

async function chatAvailable(): Promise<boolean> {
  try {
    return chatIsOn(await apiGet<ChatState>("/chat/state"));
  } catch {
    return false;
  }
}

/** A share's text for a chat message: the title (unless the text already has it), the text, the link. */
export function chatShareText(title: string, text: string, url = ""): string {
  const parts: string[] = [];
  const t = title.trim();
  const body = text.trim();
  const link = url.trim();
  if (t && !body.includes(t) && !link.includes(t)) parts.push(t);
  if (body) parts.push(body);
  if (link && !body.includes(link)) parts.push(link);
  return parts.join("\n");
}

/** Offer the choice "New mail" / "Send in chat…" when chat is on, else open the mail right away. */
export async function offerShare(share: SharedForChat, toMail: () => void): Promise<void> {
  if (await chatAvailable()) useChatShareStore.getState().offer(share, toMail);
  else toMail();
}
