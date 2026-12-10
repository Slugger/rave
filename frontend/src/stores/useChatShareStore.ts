import { create } from "zustand";

/** Something shared to Rave (Android's share sheet, the Web Share Target): text and files. */
export interface SharedForChat {
  text: string;
  files: File[];
}

interface ChatShareState {
  /** A share waiting for "New mail" or "Send in chat…"; `toMail` opens the new mail. */
  choice: (SharedForChat & { toMail: () => void }) | null;
  /** A share on its way to a chat's composer. */
  pending: (SharedForChat & { roomId: string }) | null;
  offer: (share: SharedForChat, toMail: () => void) => void;
  dismiss: () => void;
  /** Put the share in this room's composer (the room view takes it). */
  sendTo: (roomId: string) => void;
  /** The room view took it. */
  taken: () => void;
}

export const useChatShareStore = create<ChatShareState>((set, get) => ({
  choice: null,
  pending: null,
  offer: (share, toMail) => set({ choice: { ...share, toMail } }),
  dismiss: () => set({ choice: null }),
  sendTo: (roomId) => {
    const c = get().choice;
    if (!c) return;
    set({ choice: null, pending: { roomId, text: c.text, files: c.files } });
  },
  taken: () => set({ pending: null }),
}));
