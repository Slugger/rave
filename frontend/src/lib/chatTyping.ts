/**
 * Typing notifications in chat.
 *
 * Incoming: the server's `ChatTyping {room, users}` (the people typing in a
 * room now, an empty list when nobody is) is kept per room. The homeserver
 * sends a new list only when it changes, so someone typing for a minute is one
 * event; a list is dropped after TYPING_STALE_MS without news only in case a
 * stop got lost (the WebSocket reconnected meanwhile). A message from someone
 * typing takes them off at once.
 *
 * Outgoing: TypingNotifier tells the server while the user types (at most
 * every TYPING_RESEND_MS; the server's notice lasts 4 s, see backend
 * routes/chat_typing.rs) and stops when the field is cleared, the message
 * sent, the field left or the room closed.
 */
import { create } from "zustand";

export interface TypingUser {
  user_id: string;
  name: string;
}

/** How long a list without news is shown (a lost stop). */
export const TYPING_STALE_MS = 30_000;
/** How often "still typing" is repeated while the user types. */
export const TYPING_RESEND_MS = 3_000;

interface TypingState {
  rooms: Record<string, { users: TypingUser[]; at: number }>;
  set: (room: string, users: TypingUser[], now?: number) => void;
  /** Someone's message came: they are no longer typing. */
  sent: (room: string, userId: string) => void;
  /** Drop lists older than TYPING_STALE_MS. */
  expire: (now?: number) => void;
}

export const useChatTypingStore = create<TypingState>((set) => ({
  rooms: {},
  set: (room, users, now = Date.now()) =>
    set((s) => {
      const rooms = { ...s.rooms };
      if (users.length === 0) delete rooms[room];
      else rooms[room] = { users, at: now };
      return { rooms };
    }),
  sent: (room, userId) =>
    set((s) => {
      const cur = s.rooms[room];
      if (!cur || !cur.users.some((u) => u.user_id === userId)) return s;
      const rooms = { ...s.rooms };
      const users = cur.users.filter((u) => u.user_id !== userId);
      if (users.length === 0) delete rooms[room];
      else rooms[room] = { ...cur, users };
      return { rooms };
    }),
  expire: (now = Date.now()) =>
    set((s) => {
      const stale = Object.entries(s.rooms).filter(([, v]) => now - v.at >= TYPING_STALE_MS);
      if (stale.length === 0) return s;
      const rooms = { ...s.rooms };
      for (const [id] of stale) delete rooms[id];
      return { rooms };
    }),
}));

let expiry: ReturnType<typeof setInterval> | null = null;

/** A ChatTyping event from the WebSocket. */
export function applyTyping(room: string, users: TypingUser[] | undefined): void {
  useChatTypingStore.getState().set(room, users ?? []);
  if (!expiry && typeof window !== "undefined") {
    expiry = setInterval(() => {
      const st = useChatTypingStore.getState();
      st.expire();
      if (Object.keys(useChatTypingStore.getState().rooms).length === 0 && expiry) {
        clearInterval(expiry);
        expiry = null;
      }
    }, 5_000);
  }
}

const NOBODY: TypingUser[] = [];

/** The people typing in a room now. */
export function useTypingUsers(room: string | null | undefined): TypingUser[] {
  return useChatTypingStore((s) => (room ? (s.rooms[room]?.users ?? NOBODY) : NOBODY));
}

/** Which message says who types: one name, two, or one and a count of others. */
export function typingText(
  users: TypingUser[],
  t: (key: "typingOne" | "typingTwo" | "typingMany", values: Record<string, string | number>) => string,
): string | null {
  if (users.length === 0) return null;
  if (users.length === 1) return t("typingOne", { name: users[0].name });
  if (users.length === 2) return t("typingTwo", { first: users[0].name, second: users[1].name });
  return t("typingMany", { name: users[0].name, count: users.length - 1 });
}

/**
 * Tells the server whether the user is typing: `input(true)` on every change
 * with text in the field (sent at most every TYPING_RESEND_MS), `input(false)`
 * when it is empty again, `stop()` when the message is sent, the field left
 * or the room closed. Nothing is sent while `enabled` is false (Settings →
 * Chat), except a stop for a notice already sent.
 */
export class TypingNotifier {
  private active = false;
  private last = 0;

  constructor(
    private readonly send: (typing: boolean) => void,
    private readonly now: () => number = Date.now,
  ) {}

  enabled = true;

  input(hasText: boolean): void {
    if (!hasText) {
      this.stop();
      return;
    }
    if (!this.enabled) return;
    const now = this.now();
    if (this.active && now - this.last < TYPING_RESEND_MS) return;
    this.active = true;
    this.last = now;
    this.send(true);
  }

  stop(): void {
    if (!this.active) return;
    this.active = false;
    this.send(false);
  }
}
