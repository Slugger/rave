import { create } from "zustand";

/**
 * The "Archive a folder as tags" dialog: which folder it is open for. Opened
 * from a folder's menu in the sidebar and from Settings → Tags; the dialog
 * (ArchiveAsTagsDialog) is mounted in both places, which never show at once.
 */
interface ArchiveTagsState {
  folder: string | null;
  open: (folder: string) => void;
  close: () => void;
}

export const useArchiveTagsStore = create<ArchiveTagsState>((set) => ({
  folder: null,
  open: (folder) => set({ folder }),
  close: () => set({ folder: null }),
}));
