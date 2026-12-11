import { create } from "zustand";

/** The chat dialogs for starting something: a new chat with people, or joining a room by its address. */
export type ChatNewDialog = "new" | "join";

interface ChatNewState {
  dialog: ChatNewDialog | null;
  open: (dialog: ChatNewDialog) => void;
  close: () => void;
}

export const useChatNewStore = create<ChatNewState>((set) => ({
  dialog: null,
  open: (dialog) => set({ dialog }),
  close: () => set({ dialog: null }),
}));
